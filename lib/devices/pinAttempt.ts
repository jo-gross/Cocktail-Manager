/**
 * PIN entry on a device (server only, behind `POST /api/device/operator`; docs/DEVICES.md "PIN").
 *
 * One attempt runs as one transaction under a per-device advisory lock, so parallel attempts cannot overshoot the
 * failure budgets (lib/profiles/lockout.ts):
 * 1. a PIN lock of the device refuses every attempt;
 * 2. the profile has to be usable here: of the device's bar, not archived, shown on this device (stations) and, for a
 *    member profile, its member still in the bar; a locked profile refuses the attempt;
 * 3. the PIN is compared with bcrypt (against a random hash for unusable profiles, so timing tells nothing);
 * 4. success resets the profile's failures (and, while the bar attributes profiles, notes its last sign-in) and starts
 *    the operator session; a failure counts for the device and, for a usable profile, for the profile. Locks are
 *    audited (never with the PIN).
 *
 * Every failure looks the same to the caller ("PIN falsch"); only a lock and its remaining time are told.
 */
import { createLog } from '@lib/auditLog';
import { lockWorkspaceScope, runTx, type Tx } from '@lib/db/tx';
import { deviceAfterFailure, devicePinScope, isLockActive, profileAfterFailure } from '@lib/profiles/lockout';
import { archiveProfile, PROFILE_ENTITY } from '@lib/profiles/lifecycle';
import { loadDeviceDefaults } from '@lib/profiles/defaults.server';
import { verifyPin } from '@lib/profiles/secrets';
import { DEVICE_ENTITY } from './audit';
import type { ActiveDevice } from './deviceAuth';
import { isProfileOnDevice, isProfileUsable } from './operatorRules';
import { startOperatorSession } from './operatorSession';

export type PinAttemptResult =
  { kind: 'signedIn'; token: string } | { kind: 'wrongPin' } | { kind: 'profileLocked'; lockedUntil: Date } | { kind: 'deviceLocked'; lockedUntil: Date };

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

export function attemptPin(device: ActiveDevice, profileId: string, pin: string, now = new Date()): Promise<PinAttemptResult> {
  const deviceActor = { userId: null, deviceId: device.id };
  return runTx(async (tx) => {
    await lockWorkspaceScope(tx, device.workspaceId, devicePinScope(device.id));
    const state = await tx.workspaceDevice.findUniqueOrThrow({
      where: { id: device.id },
      select: { name: true, failedPinAttempts: true, pinFailureWindowStartAt: true, pinLockedUntil: true },
    });
    if (isLockActive(state.pinLockedUntil, now)) return { kind: 'deviceLocked', lockedUntil: state.pinLockedUntil };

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
    if (usable && isLockActive(usable.lockedUntil, now)) return { kind: 'profileLocked', lockedUntil: usable.lockedUntil };

    if (await verifyPin(pin, usable?.pinHash ?? null)) {
      const signedIn = usable!;
      // "Zuletzt angemeldet" only while the bar attributes profiles: else even a date tells who worked on which day.
      const { attributeProfiles } = await loadDeviceDefaults(device.workspaceId, tx);
      await tx.workspaceProfile.update({
        where: { id: signedIn.id },
        data: { failedAttempts: 0, lockedUntil: null, ...(attributeProfiles ? { lastUsedAt: now } : {}) },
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
      const profileState = profileAfterFailure(usable.failedAttempts, now);
      await tx.workspaceProfile.update({
        where: { id: usable.id },
        data: profileState.lockedUntil ? profileState : { failedAttempts: profileState.failedAttempts },
      });
      if (profileState.lockedUntil) {
        await createLog(
          tx,
          device.workspaceId,
          deviceActor,
          PROFILE_ENTITY,
          usable.id,
          'UPDATE',
          { displayName: usable.displayName, lockedUntil: null },
          {
            displayName: usable.displayName,
            lockedUntil: profileState.lockedUntil.toISOString(),
            failedAttempts: profileState.failedAttempts,
            reason: 'pin attempts',
          },
        );
        if (!deviceLocked) return { kind: 'profileLocked', lockedUntil: profileState.lockedUntil };
      }
    }
    return deviceLocked ? { kind: 'deviceLocked', lockedUntil: deviceState.pinLockedUntil! } : { kind: 'wrongPin' };
  });
}
