/**
 * PINs of operator profiles (pure, browser-safe; docs/DEVICES.md "Operators"): digits only, from the bar's shortest
 * length (`minPinLength`, 4–8, default 4) up to 8. The server keeps only a bcrypt hash (lib/profiles/secrets.ts); a
 * PIN is never logged, returned or shown to managers.
 */

/** Bounds of every PIN and of the bar setting `minPinLength`. */
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;
export const DEFAULT_MIN_PIN_LENGTH = 4;

const DIGITS = /^\d+$/;

/** Whether `pin` has digits only and a length from `minLength` to 8. */
export function isValidPin(pin: unknown, minLength: number = DEFAULT_MIN_PIN_LENGTH): pin is string {
  return typeof pin === 'string' && DIGITS.test(pin) && pin.length >= Math.max(PIN_MIN_LENGTH, minLength) && pin.length <= PIN_MAX_LENGTH;
}

/** Shape of a PIN in request bodies (any length the bar may allow); the bar's minimum is checked on top. */
export const PIN_PATTERN = new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`);
