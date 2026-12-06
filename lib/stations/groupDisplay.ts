/**
 * Which card groups the bartender view shows, in which order, and which of them start open (pure module).
 *
 * The input `{ stationIds, mode, allowShowAll }` does not say where the choice comes from: personal accounts keep it
 * in the browser (lib/stations/stationPreference.ts), and devices use their configured defaults or a browser override
 * (docs/DEVICES.md, "Stations").
 */

export const STATION_GROUP_MODES = ['ALL', 'HIGHLIGHT', 'ONLY'] as const;

/**
 * - `ALL`: every group, as without stations.
 * - `HIGHLIGHT`: the groups of the chosen stations first, marked and open; the other groups collapsed.
 * - `ONLY`: only the groups of the chosen stations.
 */
export type StationGroupMode = (typeof STATION_GROUP_MODES)[number];

export interface StationDisplayInput {
  /** Chosen stations; ids that the bar does not have (any more) are ignored. */
  stationIds: readonly string[];
  mode: StationGroupMode;
  /** Whether `ONLY` offers "show all". */
  allowShowAll: boolean;
}

export const DEFAULT_STATION_DISPLAY: StationDisplayInput = { stationIds: [], mode: 'ALL', allowShowAll: true };

/** Collapse key of the virtual "only on the guest menu" group (always the last group, never part of a station). */
export const GUEST_MENU_EXTRAS_GROUP_ID = '__guest-menu-extras';

interface StationGroup {
  id: string;
  groupNumber: number;
  stationIds?: readonly string[];
}

export interface DisplayedGroup<G> {
  group: G;
  /** Group of a chosen station (marked in the view). */
  highlighted: boolean;
  /** The chosen stations this group belongs to, in the order of the bar's station list. */
  stationIds: string[];
}

export interface GroupDisplay<G> {
  /**
   * Mode that is actually applied. Falls back to `ALL` when the bar has no stations or none of the chosen stations
   * exists, so a stale choice never empties the view.
   */
  mode: StationGroupMode;
  /** Chosen stations that exist, in the order of the bar's station list. */
  stationIds: string[];
  /** Groups to render, in display order. */
  groups: DisplayedGroup<G>[];
  /** Whether the guest-menu extras group is rendered (hidden while only the station is shown). */
  showExtras: boolean;
  /** `ONLY` after "show all": every group is visible, laid out like `HIGHLIGHT`. */
  showingAll: boolean;
  /** Number of card groups that are not rendered. */
  hiddenCount: number;
  /** `ONLY` and no group of this card belongs to a chosen station. */
  noMatch: boolean;
  /** Whether "show all" may be offered. */
  canShowAll: boolean;
}

/**
 * @param groups groups of the shown card
 * @param knownStationIds ids of the bar's stations in display order
 * @param showAll "show all" was requested (only relevant for `ONLY` with `allowShowAll`)
 */
export function resolveGroupDisplay<G extends StationGroup>(
  groups: readonly G[],
  knownStationIds: readonly string[],
  input: StationDisplayInput,
  showAll = false,
): GroupDisplay<G> {
  const sorted = [...groups].sort((a, b) => a.groupNumber - b.groupNumber);
  const chosen = new Set(input.stationIds);
  const stationIds = knownStationIds.filter((id) => chosen.has(id));
  const mode: StationGroupMode = stationIds.length === 0 ? 'ALL' : input.mode;

  if (mode === 'ALL') {
    return {
      mode,
      stationIds,
      groups: sorted.map((group) => ({ group, highlighted: false, stationIds: [] })),
      showExtras: true,
      showingAll: false,
      hiddenCount: 0,
      noMatch: false,
      canShowAll: false,
    };
  }

  const displayed = sorted.map((group) => {
    const own = new Set(group.stationIds ?? []);
    const matching = stationIds.filter((id) => own.has(id));
    return { group, highlighted: matching.length > 0, stationIds: matching };
  });
  const matching = displayed.filter((entry) => entry.highlighted);
  const others = displayed.filter((entry) => !entry.highlighted);
  const showingAll = mode === 'ONLY' && input.allowShowAll && showAll;
  const everything = mode === 'HIGHLIGHT' || showingAll;

  return {
    mode,
    stationIds,
    groups: everything ? [...matching, ...others] : matching,
    showExtras: everything,
    showingAll,
    hiddenCount: everything ? 0 : others.length,
    noMatch: mode === 'ONLY' && matching.length === 0,
    canShowAll: mode === 'ONLY' && input.allowShowAll,
  };
}

/**
 * Identifies one seeding of the open/closed state. The state is seeded when this key changes and is otherwise left to
 * the user, so manual toggles survive re-renders and reloads of the same card.
 *
 * `ALL` has one key for every card: the state is then kept across cards, as without stations.
 */
export function collapseSeedKey(cardId: string | undefined, display: Pick<GroupDisplay<unknown>, 'mode' | 'stationIds' | 'showingAll'>): string {
  if (display.mode === 'ALL') return 'ALL';
  return [cardId ?? '', display.mode, display.showingAll ? 'all' : 'station', ...display.stationIds].join('|');
}

/** Ids of the groups that start collapsed: everything that is shown but does not belong to a chosen station. */
export function seedCollapsedGroupIds(display: Pick<GroupDisplay<{ id: string }>, 'mode' | 'groups'>): Set<string> {
  if (display.mode === 'ALL') return new Set();
  return new Set([...display.groups.filter((entry) => !entry.highlighted).map((entry) => entry.group.id), GUEST_MENU_EXTRAS_GROUP_ID]);
}
