/**
 * Fixed colour palette for bar stations (pure module, used by the API schema and the UI).
 *
 * A station colour is shown as a marker (dot, border) on the page and as a filled chip with text on it.
 * Every colour therefore keeps
 * - a contrast of at least 3:1 (WCAG 1.4.11, non-text) against the surfaces of both themes
 *   (`STATION_COLOR_SURFACES`, see docs/UI-THEME.md), and
 * - a contrast of at least 4.5:1 (WCAG 1.4.3) for `STATION_COLOR_TEXT` on the colour.
 * `lib/stations/__tests__/palette.test.ts` checks both.
 */

export const STATION_COLORS = {
  red: '#e5484d',
  orange: '#cf6a0a',
  amber: '#ad7d0a',
  lime: '#64931d',
  green: '#2d9741',
  teal: '#0e9488',
  cyan: '#0f91a5',
  blue: '#3b82f6',
  indigo: '#6373f0',
  violet: '#8b5cf6',
  pink: '#d6409f',
  gray: '#7c8798',
} as const;

export type StationColorName = keyof typeof STATION_COLORS;
export type StationColor = (typeof STATION_COLORS)[StationColorName];

export const STATION_COLOR_NAMES = Object.keys(STATION_COLORS) as [StationColorName, ...StationColorName[]];
export const STATION_COLOR_VALUES = Object.values(STATION_COLORS) as [StationColor, ...StationColor[]];

/** Text colour on a filled station chip. */
export const STATION_COLOR_TEXT = '#000000';

/** Surfaces a station marker sits on: base-100 and base-200 (light), base-100 to base-300 (dark). */
export const STATION_COLOR_SURFACES = ['#ffffff', '#eef1f5', '#111620', '#1a2130', '#252e3f'] as const;

export function isStationColor(value: unknown): value is StationColor {
  return typeof value === 'string' && (STATION_COLOR_VALUES as string[]).includes(value);
}

/** Palette name of a stored colour (for labels), or undefined for no or an unknown colour. */
export function stationColorName(color: string | null | undefined): StationColorName | undefined {
  return STATION_COLOR_NAMES.find((name) => STATION_COLORS[name] === color);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio of two `#rrggbb` colours (1–21). */
export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter! + 0.05) / (darker! + 0.05);
}

/**
 * Background of a card marked with a station or profile colour: the card surface, lightly tinted with the colour (the
 * primary colour without one). It follows the light and dark theme, so text keeps its contrast.
 */
export function tintedSurface(color: string | null | undefined): string {
  return `color-mix(in srgb, ${color ?? 'var(--color-primary)'} 12%, var(--color-base-200))`;
}
