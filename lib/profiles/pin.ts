/**
 * PINs of operator profiles (pure, browser-safe; docs/DEVICES.md "Operators"): digits only, from the bar's shortest
 * length (`minPinLength`, 4–8, default 4) up to 8. The profile of a member with the role MANAGER or above in the bar
 * needs at least 6 digits (`MANAGER_MIN_PIN_LENGTH`): it reaches the bar's content on a device. The server keeps only
 * a bcrypt hash (lib/profiles/secrets.ts) and the PIN's length; a PIN is never logged, returned or shown to managers.
 */

/** Bounds of every PIN and of the bar setting `minPinLength`. */
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;
export const DEFAULT_MIN_PIN_LENGTH = 4;
/** Shortest PIN of a member profile whose member is MANAGER or above in the bar. */
export const MANAGER_MIN_PIN_LENGTH = 6;

const MANAGER_ROLES: readonly string[] = ['MANAGER', 'ADMIN', 'OWNER'];

/** Shortest PIN a profile may get: the bar's `minPinLength`, for a member with MANAGER or above at least 6. */
export function requiredPinLength(barMinPinLength: number, memberRole: string | null | undefined): number {
  return memberRole && MANAGER_ROLES.includes(memberRole) ? Math.max(barMinPinLength, MANAGER_MIN_PIN_LENGTH) : barMinPinLength;
}

/**
 * Whether a member profile has to get a new PIN before it signs in on a device: its member is MANAGER or above (now,
 * so a member promoted after setting a short PIN is caught as well) and its PIN is shorter than 6 digits, or was set
 * before its length was noted (`pinLength` null). The bar's `minPinLength` applies to new PINs only.
 */
export function pinUpdateRequired(profile: { isMemberProfile: boolean; pinLength: number | null }, memberRole: string | null | undefined): boolean {
  return profile.isMemberProfile && !!memberRole && MANAGER_ROLES.includes(memberRole) && (profile.pinLength ?? 0) < MANAGER_MIN_PIN_LENGTH;
}

const DIGITS = /^\d+$/;

/** Whether `pin` has digits only and a length from `minLength` to 8. */
export function isValidPin(pin: unknown, minLength: number = DEFAULT_MIN_PIN_LENGTH): pin is string {
  return typeof pin === 'string' && DIGITS.test(pin) && pin.length >= Math.max(PIN_MIN_LENGTH, minLength) && pin.length <= PIN_MAX_LENGTH;
}

/** Shape of a PIN in request bodies (any length the bar may allow); the bar's minimum is checked on top. */
export const PIN_PATTERN = new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`);
