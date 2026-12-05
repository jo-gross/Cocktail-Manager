import i18n from 'i18next';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatNumber, formatPercent, numberLocale } from '../NumberUtils';

describe('NumberUtils', () => {
  beforeAll(async () => {
    await i18n.init({ lng: 'de', resources: {} });
  });
  afterAll(async () => {
    await i18n.changeLanguage('de');
  });

  it('formats prices in the active UI language, not the browser locale', async () => {
    await i18n.changeLanguage('de');
    expect((8.5).formatPrice()).toBe('8,50');
    expect((1234.5).formatPrice()).toBe('1.234,50');
    expect((8.5).formatPriceEfficent()).toBe('8,50');
    expect((9).formatPriceEfficent()).toBe('9');
    expect((2.5).formatPrice({ signDisplay: 'exceptZero' })).toBe('+2,50');

    await i18n.changeLanguage('en');
    expect((8.5).formatPrice()).toBe('8.50');
    expect((1234.5).formatPrice()).toBe('1,234.50');
    expect((8.5).formatPriceEfficent()).toBe('8.50');
    expect((9).formatPriceEfficent()).toBe('9');
    expect((-2.5).formatPrice({ signDisplay: 'exceptZero' })).toBe('-2.50');
  });

  it('follows a language switch and accepts an explicit locale', async () => {
    await i18n.changeLanguage('en-GB');
    expect(numberLocale()).toBe('en-US');
    await i18n.changeLanguage('de-AT');
    expect(numberLocale()).toBe('de-DE');
    expect((8.5).formatPrice({ locale: 'en' })).toBe('8.50');
    expect((8.5).formatPrice({ locale: 'de' })).toBe('8,50');
  });

  it('formats statistics percentages with one decimal in the UI language', async () => {
    await i18n.changeLanguage('de');
    expect(formatPercent(12.345)).toBe('12,3');
    expect(formatPercent(0)).toBe('0,0');
    expect(formatPercent(1234.56)).toBe('1234,6');
    expect(formatPercent(-4.25)).toBe('-4,3');
    await i18n.changeLanguage('en');
    expect(formatPercent(12.345)).toBe('12.3');
    expect(formatPercent(1234.56)).toBe('1234.6');
    expect(formatPercent(12.345, 'de')).toBe('12,3');
  });

  it('formats amounts with the same locale', async () => {
    await i18n.changeLanguage('de');
    expect(formatNumber(1.5, { maximumFractionDigits: 2 })).toBe('1,5');
    expect(formatNumber(4, { maximumFractionDigits: 2 })).toBe('4');
    await i18n.changeLanguage('en');
    expect(formatNumber(1.5, { maximumFractionDigits: 2 })).toBe('1.5');
    expect(formatNumber(1.5, { maximumFractionDigits: 2 }, 'de')).toBe('1,5');
  });
});
