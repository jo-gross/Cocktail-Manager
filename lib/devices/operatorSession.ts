/**
 * Operator sessions (server only, docs/DEVICES.md "Operators"). A profile whose PIN was entered on a device is its
 * operator until the session ends. The `cm-operator` cookie is looked up by its hash on **every** device request and
 * counts only together with the device it was issued to; every end condition (lib/devices/operatorRules.ts) is checked
 * then, so a lock, a timeout, a PIN reset, an archived profile or a removed member takes effect with the next request.
 */
import type { Prisma, User } from '@generated/prisma/client';
import prisma from '../../prisma/prisma';
import { runTx, type Tx } from '@lib/db/tx';
import { notifyOperatorEvent } from '@lib/events/notify';
import type { DeviceOperator } from '@lib/http/requestAuth';
import { loadDeviceDefaults } from '@lib/profiles/defaults.server';
import { archiveProfile, endDeviceOperatorSessions, endOperatorSession } from '@lib/profiles/lifecycle';
import { operatorRole } from './access';
import type { ActiveDevice } from './deviceAuth';
import { readOperatorToken } from './operatorCookie';
import { effectiveAutoLockSeconds, operatorEndReason, operatorLocksAt, shouldRecordActivity } from './operatorRules';
import { hashDeviceToken, isDeviceTokenShape, newDeviceToken } from './secrets';

/** A session with its profile, the profile's member and the member's role in the device's bar. */
function sessionInclude(workspaceId: string) {
  return {
    profile: { include: { linkedUser: { include: { workspaces: { where: { workspaceId }, select: { role: true } } } } } },
  } satisfies Prisma.DeviceOperatorSessionInclude;
}

export interface ActiveOperator {
  operator: DeviceOperator;
  /** The member of a member profile: requests of the operator act as them. Null for staff without an account. */
  member: User | null;
  lastActivityAt: Date;
  startedAt: Date;
  autoLockSeconds: number;
}

/**
 * - `none`: the request carries no `cm-operator` cookie.
 * - `active`: an operator is signed in on the device.
 * - `ended`: the cookie belongs to no active session of this device (ended now or before, unknown, another device);
 *   the request runs as the device without an operator, and the answer clears the cookie unless it was `replaced`
 *   (see {@link clearsOperatorCookie}).
 */
export type OperatorLookup = { kind: 'none' } | { kind: 'active'; active: ActiveOperator } | { kind: 'ended'; replaced: boolean };

/**
 * Whether the answer clears the `cm-operator` cookie. Not when the device has another active operator session: the
 * cookie of that session went to this browser (only it holds the device cookie), so the request was sent before the
 * browser stored it, e.g. a reload that the `operator` event of an operator switch started while the sign-in was still
 * on its way. Clearing would delete the new operator's cookie, because the browser applies the answers in the order
 * they arrive.
 */
export function clearsOperatorCookie(lookup: OperatorLookup): boolean {
  return lookup.kind === 'ended' && !lookup.replaced;
}

/** An ended lookup; `replaced` when the device has an active operator session other than the cookie's. */
async function endedLookup(device: Pick<ActiveDevice, 'id'>, tokenHash: string): Promise<OperatorLookup> {
  const other = await prisma.deviceOperatorSession.findFirst({
    where: { deviceId: device.id, endedAt: null, tokenHash: { not: tokenHash } },
    select: { id: true },
  });
  return { kind: 'ended', replaced: other !== null };
}

/** When the session ends without further activity. */
export function activeOperatorLocksAt(active: Pick<ActiveOperator, 'startedAt' | 'lastActivityAt' | 'autoLockSeconds'>): Date {
  return operatorLocksAt(active, active.autoLockSeconds);
}

/** The operator of the request's `cm-operator` cookie on `device`; ends the session when an end condition holds. */
export async function authenticateOperator(
  req: { headers: { cookie?: string } },
  device: Pick<ActiveDevice, 'id' | 'workspaceId' | 'autoLockSeconds' | 'maxRole'>,
  now = new Date(),
): Promise<OperatorLookup> {
  const token = readOperatorToken(req);
  if (!token) return { kind: 'none' };
  if (!isDeviceTokenShape(token)) return { kind: 'ended', replaced: false };
  const tokenHash = hashDeviceToken(token);
  const session = await prisma.deviceOperatorSession.findUnique({ where: { tokenHash }, include: sessionInclude(device.workspaceId) });
  if (!session || session.endedAt || session.deviceId !== device.id || session.profile.workspaceId !== device.workspaceId)
    return endedLookup(device, tokenHash);

  const { profile } = session;
  const defaults = await loadDeviceDefaults(device.workspaceId);
  const autoLockSeconds = effectiveAutoLockSeconds(device, defaults.autoLockSeconds);
  const memberRole = profile.linkedUser?.workspaces[0]?.role ?? null;
  const reason = operatorEndReason(session, { ...profile, memberRole }, autoLockSeconds, now);
  if (reason) {
    await runTx(async (tx) => {
      // A removed member's profile is archived with the first request that notices it, which ends its sessions (this
      // one with them). Archiving first changes the profile before the session lock (see `OPERATOR_SESSIONS_SCOPE`).
      if (reason === 'MEMBER_REMOVED') await archiveProfile(tx, profile, { userId: null, deviceId: device.id }, 'member removed', now);
      await endOperatorSession(tx, device.workspaceId, session.id, reason, now);
    });
    // The device's only active session ended just now: nothing replaced it.
    return { kind: 'ended', replaced: false };
  }

  const linkedUser = profile.isMemberProfile ? profile.linkedUser : null;
  const member: User | null = linkedUser
    ? {
        id: linkedUser.id,
        name: linkedUser.name,
        email: linkedUser.email,
        emailVerified: linkedUser.emailVerified,
        image: linkedUser.image,
        createdAt: linkedUser.createdAt,
        updatedAt: linkedUser.updatedAt,
      }
    : null;
  return {
    kind: 'active',
    active: {
      operator: {
        sessionId: session.id,
        profileId: profile.id,
        linkedUserId: member?.id ?? null,
        role: operatorRole(member ? memberRole : null, device.maxRole),
        name: profile.displayName,
        color: profile.color,
        attributed: defaults.attributeProfiles,
      },
      member,
      lastActivityAt: session.lastActivityAt,
      startedAt: session.startedAt,
      autoLockSeconds,
    },
  };
}

/**
 * Records a real interaction of the operator (writes, the client's activity signal), at most every 30 seconds. A failed
 * write is logged and does not refuse the request.
 */
export async function recordOperatorActivity(active: ActiveOperator, now = new Date()): Promise<void> {
  if (!shouldRecordActivity(active.lastActivityAt, now)) return;
  try {
    await prisma.deviceOperatorSession.updateMany({ where: { id: active.operator.sessionId, endedAt: null }, data: { lastActivityAt: now } });
    active.lastActivityAt = now;
  } catch (error) {
    console.error('Could not record the activity of an operator:', (error as Error).message);
  }
}

/**
 * Signs `profileId` in on the device (inside the transaction of the PIN check): the previous operator of the device is
 * signed out, the new session starts now. Resolves the token of the `cm-operator` cookie (never stored).
 */
export async function startOperatorSession(
  tx: Tx,
  device: Pick<ActiveDevice, 'id' | 'workspaceId'>,
  profile: { id: string; pinVersion: number },
  now: Date,
): Promise<string> {
  // Kept or deleted like every other end of a session (lib/profiles/lifecycle.ts).
  await endDeviceOperatorSessions(tx, device.workspaceId, device.id, 'SWITCH', now);
  const token = newDeviceToken();
  await tx.deviceOperatorSession.create({
    data: {
      deviceId: device.id,
      profileId: profile.id,
      tokenHash: hashDeviceToken(token),
      pinVersion: profile.pinVersion,
      startedAt: now,
      lastActivityAt: now,
    },
  });
  await notifyOperatorEvent(tx, device.workspaceId, device.id);
  return token;
}
