import { describe, expect, it } from 'vitest';
import {
  effectiveAutoLockSeconds,
  isProfileOnDevice,
  isProfileUsable,
  operatorEndReason,
  operatorLocksAt,
  shouldRecordActivity,
} from '@lib/devices/operatorRules';
import { OPERATOR_MAX_SESSION_MS } from '@lib/profiles/config';

const now = new Date('2026-11-23T20:00:00Z');
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
const session = { startedAt: ago(600), lastActivityAt: ago(10), pinVersion: 2 };
const profile = { archivedAt: null, pinVersion: 2, isMemberProfile: false, memberRole: null };

describe('operator sessions', () => {
  it('last while nothing ends them', () => {
    expect(operatorEndReason(session, profile, 300, now)).toBeNull();
    expect(operatorEndReason(session, { ...profile, isMemberProfile: true, memberRole: 'USER' }, 300, now)).toBeNull();
  });

  it('end for every reason, the profile first', () => {
    expect(operatorEndReason(session, { ...profile, archivedAt: ago(1) }, 300, now)).toBe('REVOKED');
    expect(operatorEndReason(session, { ...profile, isMemberProfile: true, memberRole: null }, 300, now)).toBe('MEMBER_REMOVED');
    expect(operatorEndReason(session, { ...profile, pinVersion: 3 }, 300, now)).toBe('PIN_CHANGED');
    expect(operatorEndReason({ ...session, startedAt: new Date(now.getTime() - OPERATOR_MAX_SESSION_MS) }, profile, 300, now)).toBe('MAX_AGE');
    expect(operatorEndReason({ ...session, lastActivityAt: ago(300) }, profile, 300, now)).toBe('TIMEOUT');
    expect(operatorEndReason({ ...session, lastActivityAt: ago(299) }, profile, 300, now)).toBeNull();
  });

  it('lock after the inactivity of the device, else of the bar, and at the latest after 12 hours', () => {
    expect(effectiveAutoLockSeconds({ autoLockSeconds: null }, 300)).toBe(300);
    expect(effectiveAutoLockSeconds({ autoLockSeconds: 900 }, 300)).toBe(900);
    expect(operatorLocksAt(session, 300).getTime()).toBe(ago(10).getTime() + 300_000);
    const late = { startedAt: new Date(now.getTime() - OPERATOR_MAX_SESSION_MS + 60_000), lastActivityAt: now };
    expect(operatorLocksAt(late, 300).getTime()).toBe(now.getTime() + 60_000);
  });

  it('record activity at most every 30 seconds', () => {
    expect(shouldRecordActivity(ago(29), now)).toBe(false);
    expect(shouldRecordActivity(ago(30), now)).toBe(true);
  });
});

describe('profiles on a device', () => {
  it('show profiles without stations everywhere, others where a station matches; devices without stations show all', () => {
    expect(isProfileOnDevice([], ['a'])).toBe(true);
    expect(isProfileOnDevice(['a'], [])).toBe(true);
    expect(isProfileOnDevice(['a', 'b'], ['b'])).toBe(true);
    expect(isProfileOnDevice(['a'], ['b'])).toBe(false);
  });

  it('are usable while not archived and, for members, while the member belongs to the bar', () => {
    expect(isProfileUsable(profile)).toBe(true);
    expect(isProfileUsable({ ...profile, archivedAt: now })).toBe(false);
    expect(isProfileUsable({ ...profile, isMemberProfile: true, memberRole: 'MANAGER' })).toBe(true);
    expect(isProfileUsable({ ...profile, isMemberProfile: true, memberRole: null })).toBe(false);
  });
});
