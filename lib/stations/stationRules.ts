/** Rules for bar stations shared by the API, the backup import and the UI (pure module). */

/** Technical cap per workspace. */
export const MAX_STATIONS = 50;
export const MAX_STATION_NAME_LENGTH = 60;

/** Comparison key of a station name: names are unique per workspace, ignoring case and outer whitespace. */
export function stationNameKey(name: string): string {
  return name.normalize('NFC').trim().toLowerCase();
}
