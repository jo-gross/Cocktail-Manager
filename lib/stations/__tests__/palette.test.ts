import { describe, expect, it } from 'vitest';
import {
  STATION_COLORS,
  STATION_COLOR_NAMES,
  STATION_COLOR_SURFACES,
  STATION_COLOR_TEXT,
  STATION_COLOR_VALUES,
  contrastRatio,
  isStationColor,
  stationColorName,
} from '@lib/stations/palette';
import { StationCreateSchema } from '@lib/schemas/stations';
import de from '../../../locales/de/manage.json';
import en from '../../../locales/en/manage.json';

describe('station palette', () => {
  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBe(1);
    expect(contrastRatio('#767676', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#777777', '#ffffff')).toBeLessThan(4.5);
  });

  it('has distinct lower-case #rrggbb colours', () => {
    expect(new Set(STATION_COLOR_VALUES).size).toBe(STATION_COLOR_VALUES.length);
    for (const color of STATION_COLOR_VALUES) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it.each(STATION_COLOR_NAMES)('%s is visible as a marker on the surfaces of both themes (3:1)', (name) => {
    for (const surface of STATION_COLOR_SURFACES) {
      expect(contrastRatio(STATION_COLORS[name], surface), `${name} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(STATION_COLOR_NAMES)('%s keeps the chip text readable (4.5:1)', (name) => {
    expect(contrastRatio(STATION_COLORS[name], STATION_COLOR_TEXT)).toBeGreaterThanOrEqual(4.5);
  });

  it('recognises palette colours only', () => {
    expect(isStationColor(STATION_COLORS.teal)).toBe(true);
    expect(isStationColor('#123456')).toBe(false);
    expect(isStationColor(STATION_COLORS.teal.toUpperCase())).toBe(false);
    expect(isStationColor(null)).toBe(false);
    expect(stationColorName(STATION_COLORS.pink)).toBe('pink');
    expect(stationColorName('#123456')).toBeUndefined();
    expect(stationColorName(null)).toBeUndefined();
  });

  it('is the only set of colours the API accepts', () => {
    for (const color of STATION_COLOR_VALUES) expect(StationCreateSchema.safeParse({ name: 'Tresen', color }).success).toBe(true);
    expect(StationCreateSchema.safeParse({ name: 'Tresen', color: null }).success).toBe(true);
    expect(StationCreateSchema.safeParse({ name: 'Tresen', color: '#ffffff' }).success).toBe(false);
  });

  it('has a name for every colour in both languages', () => {
    expect(Object.keys(de.stations.colors).sort()).toEqual([...STATION_COLOR_NAMES].sort());
    expect(Object.keys(en.stations.colors).sort()).toEqual([...STATION_COLOR_NAMES].sort());
  });
});
