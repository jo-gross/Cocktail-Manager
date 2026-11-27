/**
 * Failure budgets of PIN entry (pure; docs/DEVICES.md "PIN"). Both live in the database, not per IP: all tablets of a
 * bar usually share one address.
 *
 * - **Per profile:** every 5th wrong PIN locks the profile for longer: 5, then 15, then 60, then 240 minutes for every
 *   further lock (`pinLockLevel`). The 15th wrong PIN since the last success or a manager's unlock locks it for good
 *   (`pinHardLockedAt`): time no longer lifts it, only a manager's unlock or a new PIN. A correct PIN resets the count
 *   and the escalation; a manager's unlock resets the count only, so the next timed locks keep growing.
 * - **Per device:** 20 wrong PINs within 10 minutes (counted from the first failure of the window) lock PIN entry on
 *   the whole device for 10 minutes. Successes do not reset it, so one known PIN cannot buy more guesses for others;
 *   a manager can lift the lock ("PIN-Sperre aufheben").
 *
 * While locked, attempts are refused before the PIN is checked and count no further.
 */

export const PROFILE_FAILURES_PER_LOCK = 5;
/** Lock of the first, second, third and every further time a profile reaches `PROFILE_FAILURES_PER_LOCK` failures. */
export const PROFILE_LOCK_MINUTES = [5, 15, 60, 240] as const;
/** Wrong PINs since the last success (or a manager's unlock) that lock a profile until a manager unlocks it. */
export const PROFILE_HARD_LOCK_FAILURES = 15;
export const DEVICE_PIN_FAILURE_LIMIT = 20;
export const DEVICE_PIN_FAILURE_WINDOW_MS = 10 * 60 * 1000;
export const DEVICE_PIN_LOCK_MS = 10 * 60 * 1000;

const MINUTE_MS = 60 * 1000;

/** Lock scope (`lockWorkspaceScope`) of PIN entry on a device: attempts and the lifting of its lock run one at a time. */
export function devicePinScope(deviceId: string): string {
  return `device-pin:${deviceId}`;
}

/**
 * Lock scope of a profile's failure count: attempts on different devices run one at a time per profile, so none of
 * them counts from a stale value. Always taken after `devicePinScope`, so the order is fixed.
 */
export function profilePinScope(profileId: string): string {
  return `profile-pin:${profileId}`;
}

export function isLockActive(lockedUntil: Date | null | undefined, now: Date): lockedUntil is Date {
  return lockedUntil != null && lockedUntil.getTime() > now.getTime();
}

/** Whole seconds until a lock ends (at least 1 while it is active). */
export function lockSecondsLeft(lockedUntil: Date, now: Date): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
}

export interface ProfileLockState {
  failedAttempts: number;
  pinLockLevel: number;
  lockedUntil: Date | null;
  pinHardLockedAt: Date | null;
}

/** The lock that refuses a PIN entry now: `hard` (until a manager unlocks it), `timed` (until `lockedUntil`) or none. */
export function profileLock(
  profile: Pick<ProfileLockState, 'lockedUntil' | 'pinHardLockedAt'>,
  now: Date,
): { kind: 'hard' } | { kind: 'timed'; until: Date } | null {
  if (profile.pinHardLockedAt) return { kind: 'hard' };
  return isLockActive(profile.lockedUntil, now) ? { kind: 'timed', until: profile.lockedUntil } : null;
}

/**
 * State of a profile after one more wrong PIN. `lockedUntil` is set when this failure starts a timed lock,
 * `pinHardLockedAt` when it starts the hard lock; both stay as they were otherwise.
 */
export function profileAfterFailure(state: Pick<ProfileLockState, 'failedAttempts' | 'pinLockLevel'>, now: Date): ProfileLockState {
  const count = state.failedAttempts + 1;
  if (count >= PROFILE_HARD_LOCK_FAILURES) return { failedAttempts: count, pinLockLevel: state.pinLockLevel, lockedUntil: null, pinHardLockedAt: now };
  if (count % PROFILE_FAILURES_PER_LOCK !== 0) return { failedAttempts: count, pinLockLevel: state.pinLockLevel, lockedUntil: null, pinHardLockedAt: null };
  const minutes = PROFILE_LOCK_MINUTES[Math.min(state.pinLockLevel, PROFILE_LOCK_MINUTES.length - 1)]!;
  return { failedAttempts: count, pinLockLevel: state.pinLockLevel + 1, lockedUntil: new Date(now.getTime() + minutes * MINUTE_MS), pinHardLockedAt: null };
}

/** After a correct PIN or a new PIN: no count, no escalation, no lock. */
export const PROFILE_LOCK_RESET = { failedAttempts: 0, pinLockLevel: 0, lockedUntil: null, pinHardLockedAt: null } as const satisfies ProfileLockState;

/** After a manager's unlock: no count and no lock, but the escalation stays (the next timed locks keep growing). */
export const PROFILE_LOCK_UNLOCKED = { failedAttempts: 0, lockedUntil: null, pinHardLockedAt: null } as const;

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
