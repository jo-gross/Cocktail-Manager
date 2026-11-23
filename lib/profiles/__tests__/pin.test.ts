import { describe, expect, it } from 'vitest';
import { isValidPin, PIN_PATTERN } from '@lib/profiles/pin';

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
});
