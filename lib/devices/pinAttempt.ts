/**
 * PIN entry on a device (server only, behind `POST /api/device/operator`; docs/DEVICES.md "PIN").
 *
 * One attempt runs as one transaction under a per-device advisory lock and, after it, one per profile, so parallel
 * attempts (on one device or on several) cannot overshoot the failure budgets (lib/profiles/lockout.ts):
 * 1. a PIN lock of the device refuses every attempt;
 * 2. the profile has to be usable here: of the device's bar, not archived, shown on this device (stations) and, for a
 *    member profile, its member still in the bar; a locked profile (for a while, or until a manager unlocks it)
 *    refuses the attempt;
 * 3. a member profile of a MANAGER (or above) whose PIN has fewer than 6 digits is refused before the PIN is checked:
 *    the member sets a new one under "Mein Bar-Profil" first (no failure counts, and nothing tells whether it was right);
 * 4. the PIN is compared with bcrypt (against a random hash for unusable profiles, so timing tells nothing);
 * 5. success resets the profile's failures and escalation (and, while the bar attributes profiles, notes its last
 *    sign-in) and starts the operator session; a failure counts for the device and, for a usable profile, for the
 *    profile. Locks are audited (never with the PIN).
 *
 * Every failure looks the same to the caller ("PIN falsch"); only a lock and its remaining time are told.
 */
import { createLog } from '@lib/auditLog';
import { lockWorkspaceScope, runTx, type Tx } from '@lib/db/tx';
import { deviceAfterFailure, devicePinScope, isLockActive, PROFILE_LOCK_RESET, profileAfterFailure, profileLock, profilePinScope } from '@lib/profiles/lockout';
import { archiveProfile, PROFILE_ENTITY } from '@lib/profiles/lifecycle';
import { loadDeviceDefaults } from '@lib/profiles/defaults.server';
import { pinUpdateRequired } from '@lib/profiles/pin';
import { verifyPin } from '@lib/profiles/secrets';
import { DEVICE_ENTITY } from './audit';
import type { ActiveDevice } from './deviceAuth';
import { isProfileOnDevice, isProfileUsable } from './operatorRules';
import { startOperatorSession } from './operatorSession';
import { operatorRole } from './access';

export type PinAttemptResult =
  | { kind: 'signedIn'; token: string }
  | { kind: 'deviceUnavailable' }
  | { kind: 'wrongPin' }
  | { kind: 'profileLocked'; lockedUntil: Date }
  | { kind: 'profileHardLocked' }
  | { kind: 'deviceLocked'; lockedUntil: Date }
  | { kind: 'pinUpdateRequired' }
  | { kind: 'managerRequired' };

/** A profile of the device's bar with what the check needs. */
async function loadProfile(tx: Tx, device: ActiveDevice, profileId: string) {
  if (!profileId) return null;
  return tx.workspaceProfile.findFirst({
    where: { id: profileId, workspaceId: device.workspaceId },
    include: {
      stations: { select: { stationId: true } },
      linkedUser: { select: { workspaces: { where: { workspaceId: device.workspaceId }, select: { role: true } } } },
    },
  });
}

export function attemptPin(device: ActiveDevice, profileId: string, pin: string, now = new Date(), managerOnly = false): Promise<PinAttemptResult> {
  const deviceActor = { userId: null, deviceId: device.id };
  return runTx(async (tx) => {
    await lockWorkspaceScope(tx, device.workspaceId, devicePinScope(device.id));
    // Keep revocation ordered with this attempt, including a successful PIN which does not update the device row.
    const [state] = await tx.$queryRaw<
      Array<Pick<ActiveDevice, 'name' | 'expiresAt' | 'maxRole' | 'failedPinAttempts' | 'pinFailureWindowStartAt' | 'pinLockedUntil'>>
    >`
      SELECT name, "expiresAt", "maxRole"::text, "failedPinAttempts", "pinFailureWindowStartAt", "pinLockedUntil"
      FROM "WorkspaceDevice"
      WHERE id = ${device.id} AND "tokenHash" = ${device.tokenHash} AND "revokedAt" IS NULL
      FOR NO KEY UPDATE`;
    if (!state || state.expiresAt.getTime() <= Date.now()) return { kind: 'deviceUnavailable' };
    if (isLockActive(state.pinLockedUntil, now)) return { kind: 'deviceLocked', lockedUntil: state.pinLockedUntil };
    // Also for ids of no profile, so the timing tells nothing.
    await lockWorkspaceScope(tx, device.workspaceId, profilePinScope(profileId));

    const profile = await loadProfile(tx, device, profileId);
    const memberRole = profile?.linkedUser?.workspaces[0]?.role ?? null;
    const deviceStationIds = device.stations.map((entry) => entry.stationId);
    const usable =
      profile &&
      isProfileUsable({ ...profile, memberRole }) &&
      isProfileOnDevice(
        profile.stations.map((entry) => entry.stationId),
        deviceStationIds,
      )
        ? profile
        : null;
    const lock = usable ? profileLock(usable, now) : null;
    if (lock?.kind === 'hard') return { kind: 'profileHardLocked' };
    if (lock?.kind === 'timed') return { kind: 'profileLocked', lockedUntil: lock.until };
    if (usable && pinUpdateRequired(usable, memberRole)) return { kind: 'pinUpdateRequired' };

    if (await verifyPin(pin, usable?.pinHash ?? null)) {
      const signedIn = usable!;
      if (managerOnly && operatorRole(memberRole, state.maxRole) !== 'MANAGER') return { kind: 'managerRequired' };
      // "Zuletzt angemeldet" only while the bar attributes profiles: else even a date tells who worked on which day.
      const { attributeProfiles } = await loadDeviceDefaults(device.workspaceId, tx);
      await tx.workspaceProfile.update({
        where: { id: signedIn.id },
        data: { ...PROFILE_LOCK_RESET, ...(attributeProfiles ? { lastUsedAt: now } : {}) },
      });
      return { kind: 'signedIn', token: await startOperatorSession(tx, device, signedIn, now) };
    }

    // A member profile whose member left is archived with the first attempt that notices it.
    if (profile && !profile.archivedAt && profile.isMemberProfile && memberRole === null) {
      await archiveProfile(tx, profile, deviceActor, 'member removed', now);
    }

    const deviceState = deviceAfterFailure(state, now);
    await tx.workspaceDevice.update({ where: { id: device.id }, data: deviceState });
    const deviceLocked = deviceState.pinLockedUntil !== null && deviceState.pinLockedUntil !== state.pinLockedUntil;
    if (deviceLocked) {
      await createLog(
        tx,
        device.workspaceId,
        deviceActor,
        DEVICE_ENTITY,
        device.id,
        'UPDATE',
        { name: state.name, pinLockedUntil: null },
        {
          name: state.name,
          pinLockedUntil: deviceState.pinLockedUntil!.toISOString(),
          reason: 'pin attempts',
        },
      );
    }

    if (usable) {
      const profileState = profileAfterFailure(usable, now);
      const locks = profileState.lockedUntil !== null || profileState.pinHardLockedAt !== null;
      await tx.workspaceProfile.update({
        where: { id: usable.id },
        data: locks ? profileState : { failedAttempts: profileState.failedAttempts },
      });
      if (locks) {
        await createLog(
          tx,
          device.workspaceId,
          deviceActor,
          PROFILE_ENTITY,
          usable.id,
          'UPDATE',
          { displayName: usable.displayName, lockedUntil: null, hardLocked: false },
          {
            displayName: usable.displayName,
            lockedUntil: profileState.lockedUntil?.toISOString() ?? null,
            hardLocked: profileState.pinHardLockedAt !== null,
            failedAttempts: profileState.failedAttempts,
            reason: 'pin attempts',
          },
        );
        if (profileState.pinHardLockedAt) return { kind: 'profileHardLocked' };
        if (!deviceLocked) return { kind: 'profileLocked', lockedUntil: profileState.lockedUntil! };
      }
    }
    return deviceLocked ? { kind: 'deviceLocked', lockedUntil: deviceState.pinLockedUntil! } : { kind: 'wrongPin' };
  });
}
