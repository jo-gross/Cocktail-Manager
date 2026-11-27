/**
 * Ending operator sessions and archiving profiles (server only, docs/DEVICES.md "Operators"). Every function takes the
 * transaction of the change; the `operator` notification reaches the devices on commit, so all their tabs return to
 * the profile picker at once.
 *
 * A bar that does not attribute profiles keeps no record of who was signed in on which device and when: its sessions
 * are deleted as soon as they end, so only active sessions exist, and its profiles note no last sign-in (`lastUsedAt`).
 * A bar that attributes profiles keeps ended sessions with their time and reason for 90 days
 * (lib/devices/operatorRetention.ts; docs/DEVICES.md "Attribution and privacy").
 */
import { createLog } from '@lib/auditLog';
import { lockWorkspaceScope, type Db, type Tx } from '@lib/db/tx';
import type { Actor } from '@lib/http/requestAuth';
import { notifyOperatorEvent } from '@lib/events/notify';
import type { OperatorEndReason } from './config';
import { DEFAULT_DEVICE_DEFAULTS, type DeviceDefaults } from './defaults';
import { loadDeviceDefaults } from './defaults.server';

export const PROFILE_ENTITY = 'WorkspaceProfile';

/**
 * Lock scope shared by every end of an operator session and by a change of the device defaults: whether an ended
 * session is kept or deleted depends on `attributeProfiles`, so a session ending while the attribution is switched off
 * reads the setting only after the switch committed, or the switch deletes it after the session's end committed.
 * Taken after the rows a transaction changes before (profiles, devices), never before them, so the order is fixed.
 */
export const OPERATOR_SESSIONS_SCOPE = 'operator-sessions';

/** Why a profile was archived (stored in its audit entry). */
export type ProfileArchiveReason = 'archived' | 'member removed' | 'member left';

/**
 * Ends the open operator sessions matching `where` (kept with time and reason while the bar attributes profiles, else
 * deleted) and notifies their devices; resolves the number of ended sessions.
 */
async function endSessions(db: Tx, workspaceId: string, where: { deviceId?: string; profileId?: string; id?: string }, reason: OperatorEndReason, now: Date) {
  const open = await db.deviceOperatorSession.findMany({ where: { ...where, endedAt: null }, select: { id: true, deviceId: true } });
  if (open.length === 0) return 0;
  const ending = { id: { in: open.map((session) => session.id) }, endedAt: null };
  await lockWorkspaceScope(db, workspaceId, OPERATOR_SESSIONS_SCOPE);
  const { attributeProfiles } = await loadDeviceDefaults(workspaceId, db);
  const { count } = attributeProfiles
    ? await db.deviceOperatorSession.updateMany({ where: ending, data: { endedAt: now, endReason: reason } })
    : await db.deviceOperatorSession.deleteMany({ where: ending });
  for (const deviceId of new Set(open.map((session) => session.deviceId))) await notifyOperatorEvent(db, workspaceId, deviceId);
  return count;
}

/**
 * The bar's device defaults were written (`PUT settings`, a backup import). When one of them changed:
 * - without attribution the bar's ended sessions are deleted and the last sign-ins of its profiles cleared, so
 *   switching it off leaves no record behind;
 * - every device of the bar reloads its operator (`operator` event), so the attribution, the lock time and its "own"
 *   queue entries apply on the tablets at once.
 */
export async function applyDeviceDefaultsChange(db: Tx, workspaceId: string, before: DeviceDefaults, after: DeviceDefaults): Promise<void> {
  const keys = Object.keys(DEFAULT_DEVICE_DEFAULTS) as (keyof DeviceDefaults)[];
  if (keys.every((key) => before[key] === after[key])) return;
  if (!after.attributeProfiles) {
    // Profiles first, then the lock (see `OPERATOR_SESSIONS_SCOPE`): sign-ins and archiving change a profile before it.
    await db.workspaceProfile.updateMany({ where: { workspaceId, lastUsedAt: { not: null } }, data: { lastUsedAt: null } });
    await lockWorkspaceScope(db, workspaceId, OPERATOR_SESSIONS_SCOPE);
    await db.deviceOperatorSession.deleteMany({ where: { endedAt: { not: null }, device: { workspaceId } } });
  }
  await notifyOperatorEvent(db, workspaceId, null);
}

export function endOperatorSession(db: Tx, workspaceId: string, sessionId: string, reason: OperatorEndReason, now: Date): Promise<number> {
  return endSessions(db, workspaceId, { id: sessionId }, reason, now);
}

/** Signs the operator of a device out (lock, another operator, revoked device). */
export function endDeviceOperatorSessions(db: Tx, workspaceId: string, deviceId: string, reason: OperatorEndReason, now: Date): Promise<number> {
  return endSessions(db, workspaceId, { deviceId }, reason, now);
}

/** Ends every session of a profile on every device (PIN changed, profile archived, member removed). */
export function endProfileSessions(db: Tx, workspaceId: string, profileId: string, reason: OperatorEndReason, now: Date): Promise<number> {
  return endSessions(db, workspaceId, { profileId }, reason, now);
}

export interface ArchivableProfile {
  id: string;
  workspaceId: string;
  displayName: string;
  archivedAt: Date | null;
}

/**
 * Archives a profile: it disappears from the pickers, its sessions end at once, and the audit log gets an entry.
 * Resolves false when it was archived already.
 */
export async function archiveProfile(db: Tx, profile: ArchivableProfile, actor: Actor, reason: ProfileArchiveReason, now: Date): Promise<boolean> {
  const { count } = await db.workspaceProfile.updateMany({ where: { id: profile.id, archivedAt: null }, data: { archivedAt: now } });
  if (count === 0) return false;
  await endProfileSessions(db, profile.workspaceId, profile.id, reason === 'archived' ? 'REVOKED' : 'MEMBER_REMOVED', now);
  await createLog(
    db,
    profile.workspaceId,
    actor,
    PROFILE_ENTITY,
    profile.id,
    'UPDATE',
    { displayName: profile.displayName, archivedAt: null },
    {
      displayName: profile.displayName,
      archivedAt: now.toISOString(),
      reason,
    },
  );
  // The profile pickers of the bar's devices reload.
  await notifyOperatorEvent(db, profile.workspaceId, null);
  return true;
}

/** A member leaves the bar or is removed: their profile there is archived in the same transaction. */
export async function archiveMemberProfile(
  db: Tx,
  workspaceId: string,
  userId: string,
  actor: Actor,
  reason: Exclude<ProfileArchiveReason, 'archived'>,
  now: Date,
) {
  const profile = await db.workspaceProfile.findUnique({
    where: { workspaceId_linkedUserId: { workspaceId, linkedUserId: userId } },
    select: { id: true, workspaceId: true, displayName: true, archivedAt: true },
  });
  if (profile && !profile.archivedAt) await archiveProfile(db, profile, actor, reason, now);
}

/** The member's role changed: the devices their profile is signed in on reload their operator (and its new role). */
export async function notifyMemberProfileDevices(db: Db, workspaceId: string, userId: string): Promise<void> {
  const sessions = await db.deviceOperatorSession.findMany({
    where: { endedAt: null, profile: { workspaceId, linkedUserId: userId } },
    select: { deviceId: true },
  });
  for (const deviceId of new Set(sessions.map((session) => session.deviceId))) await notifyOperatorEvent(db, workspaceId, deviceId);
}
