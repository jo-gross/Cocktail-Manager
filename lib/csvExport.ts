/**
 * CSV files for spreadsheets, in the convention of the UI language: German Excel expects `;` between fields and a
 * decimal comma, English a `,` and a decimal point. Starts with a UTF-8 BOM so Excel reads umlauts correctly.
 */
import { normalizeLocale } from '@lib/i18n/locales';
import { formatNumber } from '@lib/NumberUtils';

export type CsvCell = string | number | boolean | null | undefined;

const BOM = '﻿';

export function csvSeparator(locale: string): ';' | ',' {
  return normalizeLocale(locale) === 'de' ? ';' : ',';
}

/** Text that a spreadsheet would run as a formula (`=`, `+`, `-`, `@`, tab, CR) gets a leading apostrophe. */
function neutralizeFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Quotes a field when it contains the separator, a quote or a line break (quotes doubled). */
export function csvField(value: string, separator: string): string {
  return value.includes(separator) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export interface CsvOptions {
  /** UI language (`de`, `en`). */
  locale: string;
  /** Number format of numeric cells (default: two decimals). Grouping is always off. */
  number?: Intl.NumberFormatOptions;
}

/** Builds the file content: BOM, one line per row (CRLF), numbers in the locale's decimal format. */
export function buildCsv(rows: CsvCell[][], { locale, number = { minimumFractionDigits: 2, maximumFractionDigits: 2 } }: CsvOptions): string {
  const separator = csvSeparator(locale);
  const cell = (value: CsvCell): string => {
    if (value == null) return '';
    if (typeof value === 'number') return csvField(formatNumber(value, { ...number, useGrouping: false }, locale), separator);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    return csvField(neutralizeFormula(value), separator);
  };
  return BOM + rows.map((row) => row.map(cell).join(separator)).join('\r\n') + '\r\n';
}

/** Lets the browser download `content` as a CSV file. */
export function downloadCsv(content: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
