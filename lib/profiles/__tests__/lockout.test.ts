import { describe, expect, it } from 'vitest';
import {
  DEVICE_PIN_FAILURE_LIMIT,
  DEVICE_PIN_FAILURE_WINDOW_MS,
  DEVICE_PIN_LOCK_MS,
  deviceAfterFailure,
  isLockActive,
  lockSecondsLeft,
  profileAfterFailure,
  type DevicePinState,
} from '@lib/profiles/lockout';

const now = new Date('2026-11-23T20:00:00Z');
const minutes = (date: Date | null) => (date ? (date.getTime() - now.getTime()) / 60_000 : null);

describe('profile lockout', () => {
  it('locks at every 5th failure: 5, then 15, then 60 minutes', () => {
    const locks: Array<number | null> = [];
    for (let failed = 0; failed < 25; failed++) locks.push(minutes(profileAfterFailure(failed, now).lockedUntil));
    expect(locks.filter((lock) => lock !== null)).toEqual([5, 15, 60, 60, 60]);
    expect(locks.slice(0, 5)).toEqual([null, null, null, null, 5]);
    expect(profileAfterFailure(9, now)).toMatchObject({ failedAttempts: 10 });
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
