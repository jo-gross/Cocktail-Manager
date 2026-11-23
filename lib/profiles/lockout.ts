/**
 * Failure budgets of PIN entry (pure; docs/DEVICES.md "PIN"). Both live in the database, not per IP: all tablets of a
 * bar usually share one address.
 *
 * - **Per profile:** every 5th wrong PIN since the last success locks the profile, the first time for 5 minutes, then
 *   15, then 60 for every further lock. A correct PIN (or a manager's unlock) resets the count.
 * - **Per device:** 20 wrong PINs within 10 minutes (counted from the first failure of the window) lock PIN entry on
 *   the whole device for 10 minutes. Successes do not reset it, so one known PIN cannot buy more guesses for others;
 *   a manager can lift the lock ("PIN-Sperre aufheben").
 *
 * While locked, attempts are refused before the PIN is checked and count no further.
 */

export const PROFILE_FAILURES_PER_LOCK = 5;
/** Lock of the first, second and every further time a profile reaches `PROFILE_FAILURES_PER_LOCK` failures. */
export const PROFILE_LOCK_MINUTES = [5, 15, 60] as const;
export const DEVICE_PIN_FAILURE_LIMIT = 20;
export const DEVICE_PIN_FAILURE_WINDOW_MS = 10 * 60 * 1000;
export const DEVICE_PIN_LOCK_MS = 10 * 60 * 1000;

const MINUTE_MS = 60 * 1000;

/** Lock scope (`lockWorkspaceScope`) of PIN entry on a device: attempts and the lifting of its lock run one at a time. */
export function devicePinScope(deviceId: string): string {
  return `device-pin:${deviceId}`;
}

export function isLockActive(lockedUntil: Date | null | undefined, now: Date): lockedUntil is Date {
  return lockedUntil != null && lockedUntil.getTime() > now.getTime();
}

/** Whole seconds until a lock ends (at least 1 while it is active). */
export function lockSecondsLeft(lockedUntil: Date, now: Date): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
}

export interface ProfileFailureState {
  failedAttempts: number;
  lockedUntil: Date | null;
}

/** State of a profile after one more wrong PIN: `lockedUntil` is set when this failure starts a lock. */
export function profileAfterFailure(failedAttempts: number, now: Date): ProfileFailureState {
  const count = failedAttempts + 1;
  if (count % PROFILE_FAILURES_PER_LOCK !== 0) return { failedAttempts: count, lockedUntil: null };
  const lock = Math.min(count / PROFILE_FAILURES_PER_LOCK, PROFILE_LOCK_MINUTES.length) - 1;
  return { failedAttempts: count, lockedUntil: new Date(now.getTime() + PROFILE_LOCK_MINUTES[lock]! * MINUTE_MS) };
}

export interface DevicePinState {
  failedPinAttempts: number;
  pinFailureWindowStartAt: Date | null;
  pinLockedUntil: Date | null;
}

/** State of a device after one more wrong PIN: the 20th failure of a window locks the device and closes the window. */
export function deviceAfterFailure(state: DevicePinState, now: Date): DevicePinState {
  const windowStart = state.pinFailureWindowStartAt;
  const windowOpen = windowStart !== null && now.getTime() - windowStart.getTime() < DEVICE_PIN_FAILURE_WINDOW_MS;
  const count = (windowOpen ? state.failedPinAttempts : 0) + 1;
  if (count >= DEVICE_PIN_FAILURE_LIMIT) {
    return { failedPinAttempts: 0, pinFailureWindowStartAt: null, pinLockedUntil: new Date(now.getTime() + DEVICE_PIN_LOCK_MS) };
  }
  return { failedPinAttempts: count, pinFailureWindowStartAt: windowOpen ? windowStart : now, pinLockedUntil: state.pinLockedUntil };
}
