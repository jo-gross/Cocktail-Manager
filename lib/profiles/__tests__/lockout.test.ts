import { describe, expect, it } from 'vitest';
import {
  DEVICE_PIN_FAILURE_LIMIT,
  DEVICE_PIN_FAILURE_WINDOW_MS,
  DEVICE_PIN_LOCK_MS,
  deviceAfterFailure,
  isLockActive,
  lockSecondsLeft,
  PROFILE_HARD_LOCK_FAILURES,
  PROFILE_LOCK_RESET,
  PROFILE_LOCK_UNLOCKED,
  profileAfterFailure,
  profileLock,
  type DevicePinState,
  type ProfileLockState,
} from '@lib/profiles/lockout';

const now = new Date('2026-11-23T20:00:00Z');
const minutes = (date: Date | null) => (date ? (date.getTime() - now.getTime()) / 60_000 : null);

/** Applies wrong PINs one after another; returns the state after each (locks noted by the failure that starts them). */
function failures(count: number, start: ProfileLockState = { ...PROFILE_LOCK_RESET }): ProfileLockState[] {
  const states: ProfileLockState[] = [];
  let state = start;
  for (let i = 0; i < count; i++) {
    state = profileAfterFailure(state, now);
    states.push(state);
  }
  return states;
}

describe('profile lockout', () => {
  it('locks at the 5th and 10th failure for 5 and 15 minutes, and for good at the 15th', () => {
    const states = failures(PROFILE_HARD_LOCK_FAILURES);
    expect(states.map((state) => minutes(state.lockedUntil)).filter((lock) => lock !== null)).toEqual([5, 15]);
    expect(states.slice(0, 5).map((state) => minutes(state.lockedUntil))).toEqual([null, null, null, null, 5]);
    expect(states[9]).toMatchObject({ failedAttempts: 10, pinLockLevel: 2 });
    expect(states.slice(0, 14).every((state) => state.pinHardLockedAt === null)).toBe(true);
    expect(states[14]).toMatchObject({ failedAttempts: 15, pinLockLevel: 2, lockedUntil: null, pinHardLockedAt: now });
    expect(profileLock(states[14]!, new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000))).toEqual({ kind: 'hard' });
  });

  it("keeps the escalation after a manager's unlock: 60, then 240 minutes, and the hard lock again after 15", () => {
    const first = failures(PROFILE_HARD_LOCK_FAILURES).at(-1)!;
    const unlocked = { ...first, ...PROFILE_LOCK_UNLOCKED };
    expect(profileLock(unlocked, now)).toBeNull();
    const again = failures(PROFILE_HARD_LOCK_FAILURES, unlocked);
    expect(again.map((state) => minutes(state.lockedUntil)).filter((lock) => lock !== null)).toEqual([60, 240]);
    expect(again.at(-1)!.pinHardLockedAt).toEqual(now);
    const third = failures(10, { ...again.at(-1)!, ...PROFILE_LOCK_UNLOCKED });
    expect(third.map((state) => minutes(state.lockedUntil)).filter((lock) => lock !== null)).toEqual([240, 240]);
  });

  it('a correct PIN or a new PIN resets the count and the escalation', () => {
    const state = { ...failures(10).at(-1)!, ...PROFILE_LOCK_RESET };
    expect(failures(5, state).map((entry) => minutes(entry.lockedUntil))[4]).toBe(5);
  });

  it('tells which lock refuses an entry now', () => {
    expect(profileLock({ lockedUntil: null, pinHardLockedAt: null }, now)).toBeNull();
    expect(profileLock({ lockedUntil: new Date(now.getTime() - 1), pinHardLockedAt: null }, now)).toBeNull();
    expect(profileLock({ lockedUntil: new Date(now.getTime() + 1000), pinHardLockedAt: null }, now)).toEqual({
      kind: 'timed',
      until: new Date(now.getTime() + 1000),
    });
    expect(profileLock({ lockedUntil: new Date(now.getTime() + 1000), pinHardLockedAt: now }, now)).toEqual({ kind: 'hard' });
  });

  it('knows whether a lock is active and how long it lasts', () => {
    expect(isLockActive(null, now)).toBe(false);
    expect(isLockActive(new Date(now.getTime() - 1), now)).toBe(false);
    expect(isLockActive(new Date(now.getTime() + 1), now)).toBe(true);
    expect(lockSecondsLeft(new Date(now.getTime() + 90_500), now)).toBe(91);
    expect(lockSecondsLeft(new Date(now.getTime() + 10), now)).toBe(1);
  });
});

describe('device lockout', () => {
  const fresh: DevicePinState = { failedPinAttempts: 0, pinFailureWindowStartAt: null, pinLockedUntil: null };

  it(`locks the device for 10 minutes at the ${DEVICE_PIN_FAILURE_LIMIT}th failure within 10 minutes`, () => {
    let state = fresh;
    for (let failure = 1; failure < DEVICE_PIN_FAILURE_LIMIT; failure++) {
      state = deviceAfterFailure(state, now);
      expect(state).toMatchObject({ failedPinAttempts: failure, pinFailureWindowStartAt: now, pinLockedUntil: null });
    }
    state = deviceAfterFailure(state, new Date(now.getTime() + DEVICE_PIN_FAILURE_WINDOW_MS - 1));
    expect(state.failedPinAttempts).toBe(0);
    expect(state.pinLockedUntil!.getTime()).toBe(now.getTime() + DEVICE_PIN_FAILURE_WINDOW_MS - 1 + DEVICE_PIN_LOCK_MS);
  });

  it('starts a new window once the old one is over', () => {
    const old = { failedPinAttempts: 19, pinFailureWindowStartAt: new Date(now.getTime() - DEVICE_PIN_FAILURE_WINDOW_MS), pinLockedUntil: null };
    expect(deviceAfterFailure(old, now)).toEqual({ failedPinAttempts: 1, pinFailureWindowStartAt: now, pinLockedUntil: null });
  });
});
