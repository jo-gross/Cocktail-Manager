import { useCallback, useEffect, useMemo, useState } from 'react';
import { getStations } from '@lib/network/stations';
import { collapseSeedKey, resolveGroupDisplay, seedCollapsedGroupIds, type GroupDisplay, type StationDisplayInput } from '@lib/stations/groupDisplay';
import {
  DEFAULT_STATION_PREFERENCE,
  readStationPreference,
  toStationDisplayInput,
  writeStationPreference,
  type StationPreference,
} from '@lib/stations/stationPreference';
import type { CardDto, CardGroupDto } from '@lib/schemas/cards';
import type { StationDto } from '@lib/schemas/stations';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import { deviceStationDisplay } from '@lib/devices/clientMode';

const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

export interface StationView {
  /** Stations of the bar in display order; empty until loaded and for bars without stations. */
  stations: StationDto[];
  preference: StationPreference;
  setPreference: (preference: StationPreference) => void;
  /** Input of the group display (see lib/stations/groupDisplay.ts). */
  display: StationDisplayInput;
  /** The choice comes from the device configuration (managed centrally, not changeable in the bar view). */
  fromDevice: boolean;
  /** Chosen stations that exist, in the bar's order ("Meine Station", the station of new queue entries). */
  activeStationIds: string[];
}

/**
 * Stations of the bar and the station choice: of a personal account (per workspace, kept in this browser), or of the
 * paired device (its configuration, with `allowShowAll` from the device). Without a network the list comes from the
 * service worker's API cache; if it cannot be loaded at all the view behaves as without stations.
 */
export function useStationView(workspaceId: string | undefined, device?: DeviceSessionDto): StationView {
  const [loadedStations, setStations] = useState<StationDto[]>([]);
  const [preference, setPreferenceState] = useState<StationPreference>(DEFAULT_STATION_PREFERENCE);
  const fromDevice = device !== undefined;

  useEffect(() => {
    // A device brings the stations of its bar with its configuration.
    if (!workspaceId || fromDevice) return;
    let cancelled = false;
    setPreferenceState(readStationPreference(browserStorage(), workspaceId));
    getStations(workspaceId)
      .then((list) => !cancelled && setStations(list))
      .catch((error) => {
        console.error('useStationView -> getStations', error);
        if (!cancelled) setStations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, fromDevice]);

  const setPreference = useCallback(
    (next: StationPreference) => {
      setPreferenceState(next);
      if (workspaceId) writeStationPreference(browserStorage(), workspaceId, next);
    },
    [workspaceId],
  );

  const stations = useMemo(() => (device ? device.stations : loadedStations), [device, loadedStations]);
  const display = useMemo(() => (device ? deviceStationDisplay(device) : toStationDisplayInput(preference)), [device, preference]);
  const activeStationIds = useMemo(
    () => stations.filter((station) => display.stationIds.includes(station.id)).map((station) => station.id),
    [stations, display],
  );
  return { stations, preference, setPreference, display, fromDevice, activeStationIds };
}

export interface CardGroupDisplayState {
  display: GroupDisplay<CardGroupDto>;
  collapsedGroupIds: ReadonlySet<string>;
  toggleGroup: (groupId: string) => void;
  /** "Show all" / back to the station only (`ONLY` mode). */
  setShowAll: (showAll: boolean) => void;
}

/**
 * Display and open/closed state of the groups of the shown card.
 *
 * The state is seeded once per `collapseSeedKey` (card, mode, stations): afterwards only the user changes it, so
 * manual toggles survive re-renders, queue refreshes and reloads of the card. Without stations the key never changes
 * and all groups start open, as before.
 */
export function useCardGroupDisplay(card: CardDto | undefined, stations: readonly StationDto[], input: StationDisplayInput): CardGroupDisplayState {
  const inputKey = `${input.mode}|${input.stationIds.join(',')}`;
  // "Show all" belongs to one choice; a changed choice starts with the station only again.
  const [showAllFor, setShowAllFor] = useState<string | null>(null);
  const showAll = showAllFor === inputKey;

  const stationIds = useMemo(() => stations.map((station) => station.id), [stations]);
  const display = useMemo(() => resolveGroupDisplay(card?.groups ?? [], stationIds, input, showAll), [card, stationIds, input, showAll]);

  const seedKey = collapseSeedKey(card?.id, display);
  const [collapsed, setCollapsed] = useState<{ key: string; ids: ReadonlySet<string> }>({ key: 'ALL', ids: new Set() });
  // Seeding during render (not in an effect) avoids one frame with the previous state.
  if (collapsed.key !== seedKey) setCollapsed({ key: seedKey, ids: seedCollapsedGroupIds(display) });

  const toggleGroup = useCallback((groupId: string) => {
    setCollapsed((previous) => {
      const ids = new Set(previous.ids);
      if (!ids.delete(groupId)) ids.add(groupId);
      return { key: previous.key, ids };
    });
  }, []);

  const setShowAll = useCallback((next: boolean) => setShowAllFor(next ? inputKey : null), [inputKey]);

  return { display, collapsedGroupIds: collapsed.key === seedKey ? collapsed.ids : seedCollapsedGroupIds(display), toggleGroup, setShowAll };
}
