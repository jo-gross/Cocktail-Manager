import 'react';
import i18n from 'i18next';
import { toIntlLocale } from '@lib/i18n/format';

interface FormatProps {
  signDisplay?: 'always' | 'auto' | 'exceptZero' | 'negative' | 'never';
  /** App locale (`de`, `en`) or BCP 47 tag; default: the active UI language. */
  locale?: string;
}

declare global {
  interface Number {
    formatPriceEfficent(props?: FormatProps): string;
    formatPrice(props?: FormatProps): string;
  }
}

/**
 * BCP 47 tag for numbers in the active UI language (i18next), not the browser's: "8,50" in German, "8.50" in
 * English. Without an initialised i18next (server) the default locale applies.
 */
export function numberLocale(locale?: string): string {
  return toIntlLocale(locale ?? i18n.language);
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions, locale?: string): string {
  return value.toLocaleString(numberLocale(locale), options);
}

/** Percentage value with one decimal (without the `%` sign), like `toFixed(1)` but localized: "12,5" / "12.5". */
export function formatPercent(value: number, locale?: string): string {
  return formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false }, locale);
}

Number.prototype.formatPriceEfficent = function (props?: FormatProps) {
  return formatNumber(
    Math.round(this.valueOf() * 10 ** 2) / 10 ** 2,
    {
      signDisplay: props?.signDisplay,
      minimumFractionDigits: this.valueOf() % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    },
    props?.locale,
  );
};

Number.prototype.formatPrice = function (props?: FormatProps): string {
  return formatNumber(
    this.valueOf(),
    {
      signDisplay: props?.signDisplay,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    },
    props?.locale,
  );
};
