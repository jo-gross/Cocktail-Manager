/**
 * Colour of a new profile without a chosen one (pure): a random palette colour that no active profile of the bar uses
 * yet, else one of the least used, so profiles stay told apart as long as the palette allows.
 */
import { STATION_COLOR_VALUES, type StationColor } from '@lib/stations/palette';

export function pickProfileColor(usedColors: readonly string[], random: () => number = Math.random): StationColor {
  const uses = new Map<string, number>(STATION_COLOR_VALUES.map((color) => [color, 0]));
  for (const color of usedColors) if (uses.has(color)) uses.set(color, uses.get(color)! + 1);
  const fewest = Math.min(...uses.values());
  const candidates = STATION_COLOR_VALUES.filter((color) => uses.get(color) === fewest);
  return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))]!;
}
