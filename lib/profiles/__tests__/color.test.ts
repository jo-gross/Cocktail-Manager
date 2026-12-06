import { describe, expect, it } from 'vitest';
import { pickProfileColor } from '@lib/profiles/color';
import { STATION_COLORS, STATION_COLOR_VALUES } from '@lib/stations/palette';

describe('pickProfileColor', () => {
  it('picks a colour no profile uses yet', () => {
    const used = STATION_COLOR_VALUES.filter((color) => color !== STATION_COLORS.teal);
    for (const random of [0, 0.5, 0.999]) expect(pickProfileColor(used, () => random)).toBe(STATION_COLORS.teal);
  });

  it('spreads randomly over the free colours', () => {
    const picks = new Set([0, 0.3, 0.6, 0.999].map((random) => pickProfileColor([STATION_COLORS.red], () => random)));
    expect(picks.size).toBeGreaterThan(1);
    expect(picks.has(STATION_COLORS.red)).toBe(false);
  });

  it('falls back to the least used colour when every colour is taken', () => {
    const used = [...STATION_COLOR_VALUES, ...STATION_COLOR_VALUES.filter((color) => color !== STATION_COLORS.blue)];
    expect(pickProfileColor(used, () => 0.7)).toBe(STATION_COLORS.blue);
  });
});
