/**
 * When an operator session ends (pure; docs/DEVICES.md "Operators"). The server checks these conditions on every
 * request of the device and ends the session as soon as one holds:
 * - the profile was archived (`REVOKED`), its member left the bar (`MEMBER_REMOVED`) or its PIN changed (`PIN_CHANGED`);
 * - 12 hours after the PIN was entered (`MAX_AGE`);
 * - no activity for the device's `autoLockSeconds`, else the bar's `deviceAutoLockSeconds` (`TIMEOUT`).
 * A revoked or expired device ends with the device itself (its requests are refused).
 */
import { OPERATOR_ACTIVITY_INTERVAL_MS, OPERATOR_MAX_SESSION_MS, type OperatorEndReason } from '@lib/profiles/config';

export interface OperatorSessionTimes {
  startedAt: Date;
  lastActivityAt: Date;
  pinVersion: number;
}

export interface OperatorProfileState {
  archivedAt: Date | null;
  pinVersion: number;
  isMemberProfile: boolean;
  /** Live role of the profile's member in the bar; null when the profile has no member or the member is gone. */
  memberRole: string | null;
}

/** Inactivity lock of a device: its own value, else the default of the bar. */
export function effectiveAutoLockSeconds(device: { autoLockSeconds: number | null }, barDefaultSeconds: number): number {
  return device.autoLockSeconds ?? barDefaultSeconds;
}

/** Whether a profile can act at all: not archived, and a member profile only while its member belongs to the bar. */
export function isProfileUsable(profile: Pick<OperatorProfileState, 'archivedAt' | 'isMemberProfile' | 'memberRole'>): boolean {
  return profile.archivedAt === null && (!profile.isMemberProfile || profile.memberRole !== null);
}

/** When the session ends without further activity: after the inactivity lock or at the 12-hour maximum. */
export function operatorLocksAt(session: Pick<OperatorSessionTimes, 'startedAt' | 'lastActivityAt'>, autoLockSeconds: number): Date {
  return new Date(Math.min(session.lastActivityAt.getTime() + autoLockSeconds * 1000, session.startedAt.getTime() + OPERATOR_MAX_SESSION_MS));
}

/** Why the session has to end at `now`, or null while it lasts. */
export function operatorEndReason(session: OperatorSessionTimes, profile: OperatorProfileState, autoLockSeconds: number, now: Date): OperatorEndReason | null {
  if (profile.archivedAt !== null) return 'REVOKED';
  if (profile.isMemberProfile && profile.memberRole === null) return 'MEMBER_REMOVED';
  if (session.pinVersion !== profile.pinVersion) return 'PIN_CHANGED';
  if (now.getTime() - session.startedAt.getTime() >= OPERATOR_MAX_SESSION_MS) return 'MAX_AGE';
  if (now.getTime() - session.lastActivityAt.getTime() >= autoLockSeconds * 1000) return 'TIMEOUT';
  return null;
}

/** Whether a real request at `now` records activity (at most every 30 seconds). */
export function shouldRecordActivity(lastActivityAt: Date, now: Date): boolean {
  return now.getTime() - lastActivityAt.getTime() >= OPERATOR_ACTIVITY_INTERVAL_MS;
}

/**
 * Whether a device shows a profile: profiles without stations everywhere, profiles with stations on devices that
 * share one of them. A device without stations shows every profile.
 */
export function isProfileOnDevice(profileStationIds: readonly string[], deviceStationIds: readonly string[]): boolean {
  if (profileStationIds.length === 0 || deviceStationIds.length === 0) return true;
  return profileStationIds.some((id) => deviceStationIds.includes(id));
}
