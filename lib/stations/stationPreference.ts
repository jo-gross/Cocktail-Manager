/**
 * Station choice of a personal account for the bartender view, per workspace in this browser (localStorage).
 * Pure module: the storage is passed in.
 */
import { DEFAULT_STATION_DISPLAY, STATION_GROUP_MODES, type StationDisplayInput, type StationGroupMode } from './groupDisplay';
import { MAX_STATIONS } from './stationRules';

export interface StationPreference {
  stationIds: string[];
  mode: StationGroupMode;
}

export const DEFAULT_STATION_PREFERENCE: StationPreference = { stationIds: [], mode: 'ALL' };

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'setItem' | 'removeItem'>;

export function stationPreferenceKey(workspaceId: string): string {
  return `cm.stationView.${workspaceId}`;
}

export function parseStationPreference(raw: string | null | undefined): StationPreference {
  if (!raw) return DEFAULT_STATION_PREFERENCE;
  try {
    const value = JSON.parse(raw) as { stationIds?: unknown; mode?: unknown } | null;
    if (!value || typeof value !== 'object') return DEFAULT_STATION_PREFERENCE;
    const stationIds = Array.isArray(value.stationIds)
      ? [...new Set(value.stationIds.filter((id): id is string => typeof id === 'string' && id.length > 0))].slice(0, MAX_STATIONS)
      : [];
    const mode = STATION_GROUP_MODES.find((candidate) => candidate === value.mode) ?? 'ALL';
    return { stationIds, mode };
  } catch {
    return DEFAULT_STATION_PREFERENCE;
  }
}

export function readStationPreference(storage: ReadStorage | null | undefined, workspaceId: string): StationPreference {
  try {
    return parseStationPreference(storage?.getItem(stationPreferenceKey(workspaceId)));
  } catch {
    // Storage blocked (private mode, policy): behave as if nothing was chosen.
    return DEFAULT_STATION_PREFERENCE;
  }
}

/** The default choice is not stored, so bars that never use stations leave no trace in the browser. */
export function writeStationPreference(storage: WriteStorage | null | undefined, workspaceId: string, preference: StationPreference): void {
  try {
    if (preference.stationIds.length === 0 && preference.mode === 'ALL') storage?.removeItem(stationPreferenceKey(workspaceId));
    else storage?.setItem(stationPreferenceKey(workspaceId), JSON.stringify({ stationIds: preference.stationIds, mode: preference.mode }));
  } catch {
    // Not persisted; the choice still applies until the page is left.
  }
}

/** Personal accounts may always show all groups. */
export function toStationDisplayInput(preference: StationPreference): StationDisplayInput {
  return { ...DEFAULT_STATION_DISPLAY, stationIds: preference.stationIds, mode: preference.mode };
}

/**
 * A bar device's own adjustment of the group display in this browser, over its configuration (`base`). It is kept
 * together with the configuration it was made for: once a manager changes the device's stations or group display,
 * the new configuration applies again.
 */
export function deviceStationPreferenceKey(deviceId: string): string {
  return `cm.stationView.device.${deviceId}`;
}

const baseFingerprint = (base: StationPreference) => `${base.mode}|${base.stationIds.join(',')}`;

export function readDeviceStationOverride(storage: ReadStorage | null | undefined, deviceId: string, base: StationPreference): StationPreference | null {
  try {
    const raw = storage?.getItem(deviceStationPreferenceKey(deviceId));
    if (!raw) return null;
    const value = JSON.parse(raw) as { base?: unknown; preference?: unknown } | null;
    if (!value || value.base !== baseFingerprint(base)) return null;
    return parseStationPreference(JSON.stringify(value.preference));
  } catch {
    return null;
  }
}

/** `null` returns to the device's configuration. */
export function writeDeviceStationOverride(
  storage: WriteStorage | null | undefined,
  deviceId: string,
  base: StationPreference,
  preference: StationPreference | null,
): void {
  try {
    if (!preference) storage?.removeItem(deviceStationPreferenceKey(deviceId));
    else storage?.setItem(deviceStationPreferenceKey(deviceId), JSON.stringify({ base: baseFingerprint(base), preference }));
  } catch {
    // Not persisted; the choice still applies until the page is left.
  }
}
