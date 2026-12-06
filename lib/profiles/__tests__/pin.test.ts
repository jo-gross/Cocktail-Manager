import { describe, expect, it } from 'vitest';
import { isValidPin, MANAGER_MIN_PIN_LENGTH, PIN_PATTERN, pinUpdateRequired, requiredPinLength } from '@lib/profiles/pin';

describe('PINs', () => {
  it('have digits only, from the bar minimum up to 8', () => {
    expect(isValidPin('4711')).toBe(true);
    expect(isValidPin('12345678')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('123456789')).toBe(false);
    for (const pin of ['12a4', ' 1234', '1234 ', '12.4', '١٢٣٤', '']) expect(isValidPin(pin), pin).toBe(false);
    expect(isValidPin(4711)).toBe(false);
  });

  it('follow the bar minimum, never below 4', () => {
    expect(isValidPin('12345', 6)).toBe(false);
    expect(isValidPin('123456', 6)).toBe(true);
    expect(isValidPin('123', 2)).toBe(false);
  });

  it('the request pattern allows every length a bar may want', () => {
    expect(PIN_PATTERN.test('1234')).toBe(true);
    expect(PIN_PATTERN.test('12345678')).toBe(true);
    expect(PIN_PATTERN.test('123')).toBe(false);
    expect(PIN_PATTERN.test('123456789')).toBe(false);
  });

  it(`members with MANAGER or above need at least ${MANAGER_MIN_PIN_LENGTH} digits; staff and USER members the bar minimum`, () => {
    expect(requiredPinLength(4, null)).toBe(4);
    expect(requiredPinLength(4, 'USER')).toBe(4);
    for (const role of ['MANAGER', 'ADMIN', 'OWNER']) expect(requiredPinLength(4, role), role).toBe(6);
    expect(requiredPinLength(8, 'MANAGER')).toBe(8);
  });

  it('a MANAGER member signs in on a device only with a PIN of 6 digits or more (also after a promotion)', () => {
    const member = (pinLength: number | null) => ({ isMemberProfile: true, pinLength });
    expect(pinUpdateRequired(member(4), 'USER')).toBe(false);
    // Promoted after setting a 4-digit PIN: the rule applies at the next sign-in.
    expect(pinUpdateRequired(member(4), 'MANAGER')).toBe(true);
    expect(pinUpdateRequired(member(5), 'OWNER')).toBe(true);
    expect(pinUpdateRequired(member(6), 'MANAGER')).toBe(false);
    // Set before the length was noted: unknown, so a new PIN is needed.
    expect(pinUpdateRequired(member(null), 'ADMIN')).toBe(true);
    expect(pinUpdateRequired(member(null), 'USER')).toBe(false);
    expect(pinUpdateRequired({ isMemberProfile: false, pinLength: 4 }, null)).toBe(false);
  });
});
