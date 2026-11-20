import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATION_DISPLAY,
  GUEST_MENU_EXTRAS_GROUP_ID,
  collapseSeedKey,
  resolveGroupDisplay,
  seedCollapsedGroupIds,
  type StationDisplayInput,
} from '@lib/stations/groupDisplay';
import { stationNameKey } from '@lib/stations/stationRules';

const STATIONS = ['tresen', 'tiki', 'shots'];

// Deliberately not in groupNumber order.
const GROUPS = [
  { id: 'g3', groupNumber: 2, stationIds: ['tiki'] },
  { id: 'g1', groupNumber: 0, stationIds: [] },
  { id: 'g2', groupNumber: 1, stationIds: ['tresen', 'tiki'] },
  { id: 'g4', groupNumber: 3 },
  { id: 'g5', groupNumber: 4, stationIds: ['shots', 'deleted-station'] },
];

const input = (mode: StationDisplayInput['mode'], stationIds: string[], allowShowAll = true): StationDisplayInput => ({ mode, stationIds, allowShowAll });
const ids = (display: { groups: Array<{ group: { id: string } }> }) => display.groups.map((entry) => entry.group.id);
const highlighted = (display: { groups: Array<{ group: { id: string }; highlighted: boolean }> }) =>
  display.groups.filter((entry) => entry.highlighted).map((entry) => entry.group.id);

describe('resolveGroupDisplay', () => {
  it('ALL shows every group in card order without marks', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('ALL', ['tiki']));
    expect(display).toMatchObject({ mode: 'ALL', showExtras: true, showingAll: false, hiddenCount: 0, noMatch: false, canShowAll: false });
    expect(ids(display)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
    expect(highlighted(display)).toEqual([]);
    expect(resolveGroupDisplay(GROUPS, STATIONS, DEFAULT_STATION_DISPLAY)).toMatchObject({ mode: 'ALL', stationIds: [] });
  });

  it('does not reorder the input', () => {
    const groups = [...GROUPS];
    resolveGroupDisplay(groups, STATIONS, input('HIGHLIGHT', ['tiki']));
    expect(groups).toEqual(GROUPS);
  });

  it('HIGHLIGHT puts the groups of the station first and keeps the card order inside both parts', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('HIGHLIGHT', ['tiki']));
    expect(display).toMatchObject({ mode: 'HIGHLIGHT', stationIds: ['tiki'], showExtras: true, hiddenCount: 0, noMatch: false, canShowAll: false });
    expect(ids(display)).toEqual(['g2', 'g3', 'g1', 'g4', 'g5']);
    expect(highlighted(display)).toEqual(['g2', 'g3']);
    expect(display.groups[0]!.stationIds).toEqual(['tiki']);
  });

  it('supports several stations and reports them in the order of the station list', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('HIGHLIGHT', ['shots', 'tresen']));
    expect(display.stationIds).toEqual(['tresen', 'shots']);
    expect(ids(display)).toEqual(['g2', 'g5', 'g1', 'g3', 'g4']);
    expect(display.groups[0]!.stationIds).toEqual(['tresen']);
    const both = resolveGroupDisplay(GROUPS, STATIONS, input('ONLY', ['tiki', 'tresen']));
    expect(both.groups.find((entry) => entry.group.id === 'g2')!.stationIds).toEqual(['tresen', 'tiki']);
  });

  it('ONLY shows only the groups of the station and hides the extras group', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('ONLY', ['tiki']));
    expect(display).toMatchObject({ mode: 'ONLY', showExtras: false, showingAll: false, hiddenCount: 3, noMatch: false, canShowAll: true });
    expect(ids(display)).toEqual(['g2', 'g3']);
  });

  it('ONLY with "show all" lays everything out like HIGHLIGHT', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('ONLY', ['tiki']), true);
    expect(display).toMatchObject({ mode: 'ONLY', showExtras: true, showingAll: true, hiddenCount: 0, canShowAll: true });
    expect(ids(display)).toEqual(['g2', 'g3', 'g1', 'g4', 'g5']);
    expect(highlighted(display)).toEqual(['g2', 'g3']);
  });

  it('ONLY without allowShowAll ignores "show all"', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('ONLY', ['tiki'], false), true);
    expect(display).toMatchObject({ showingAll: false, canShowAll: false, hiddenCount: 3, showExtras: false });
    expect(ids(display)).toEqual(['g2', 'g3']);
  });

  it('ONLY without a matching group reports noMatch', () => {
    const groups = GROUPS.filter((group) => !group.stationIds?.includes('shots'));
    const display = resolveGroupDisplay(groups, STATIONS, input('ONLY', ['shots']));
    expect(display).toMatchObject({ mode: 'ONLY', noMatch: true, hiddenCount: 4, canShowAll: true });
    expect(display.groups).toEqual([]);
    const all = resolveGroupDisplay(groups, STATIONS, input('ONLY', ['shots']), true);
    expect(all).toMatchObject({ noMatch: true, showingAll: true });
    expect(ids(all)).toEqual(['g1', 'g2', 'g3', 'g4']);
    expect(highlighted(all)).toEqual([]);
  });

  it('treats groups without stations as "other"', () => {
    const display = resolveGroupDisplay(GROUPS, STATIONS, input('HIGHLIGHT', ['tresen', 'tiki', 'shots']));
    expect(display.groups.filter((entry) => !entry.highlighted).map((entry) => entry.group.id)).toEqual(['g1', 'g4']);
  });

  it('ignores unknown station ids in the choice and on the groups', () => {
    const mixed = resolveGroupDisplay(GROUPS, STATIONS, input('ONLY', ['deleted-station', 'tiki', 'never-existed']));
    expect(mixed.stationIds).toEqual(['tiki']);
    expect(ids(mixed)).toEqual(['g2', 'g3']);

    // A choice of only unknown stations must not empty the view: it falls back to ALL.
    for (const mode of ['HIGHLIGHT', 'ONLY'] as const) {
      const stale = resolveGroupDisplay(GROUPS, STATIONS, input(mode, ['deleted-station']));
      expect(stale).toMatchObject({ mode: 'ALL', stationIds: [], noMatch: false, hiddenCount: 0, showExtras: true });
      expect(ids(stale)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
      expect(highlighted(stale)).toEqual([]);
    }
  });

  it('falls back to ALL without a choice or when the bar has no stations', () => {
    expect(resolveGroupDisplay(GROUPS, STATIONS, input('ONLY', []))).toMatchObject({ mode: 'ALL', hiddenCount: 0 });
    const noStations = resolveGroupDisplay(GROUPS, [], input('ONLY', ['tiki']));
    expect(noStations).toMatchObject({ mode: 'ALL', hiddenCount: 0, noMatch: false, canShowAll: false, showExtras: true });
    expect(ids(noStations)).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
  });

  it('handles a card without groups', () => {
    expect(resolveGroupDisplay([], STATIONS, input('ALL', []))).toMatchObject({ groups: [], noMatch: false });
    expect(resolveGroupDisplay([], STATIONS, input('HIGHLIGHT', ['tiki']))).toMatchObject({ groups: [], noMatch: false });
    expect(resolveGroupDisplay([], STATIONS, input('ONLY', ['tiki']))).toMatchObject({ groups: [], noMatch: true, hiddenCount: 0 });
  });
});

describe('collapse seeding', () => {
  const seed = (mode: StationDisplayInput['mode'], stationIds: string[], showAll = false) =>
    seedCollapsedGroupIds(resolveGroupDisplay(GROUPS, STATIONS, input(mode, stationIds), showAll));

  it('ALL starts with every group open', () => {
    expect(seed('ALL', ['tiki'])).toEqual(new Set());
  });

  it('HIGHLIGHT opens the groups of the station and collapses the others, including the extras group', () => {
    expect(seed('HIGHLIGHT', ['tiki'])).toEqual(new Set(['g1', 'g4', 'g5', GUEST_MENU_EXTRAS_GROUP_ID]));
  });

  it('ONLY opens the groups of the station; after "show all" the others come collapsed', () => {
    expect(seed('ONLY', ['tiki'])).toEqual(new Set([GUEST_MENU_EXTRAS_GROUP_ID]));
    expect(seed('ONLY', ['tiki'], true)).toEqual(new Set(['g1', 'g4', 'g5', GUEST_MENU_EXTRAS_GROUP_ID]));
  });

  it('seeds once per card and choice', () => {
    const key = (cardId: string | undefined, mode: StationDisplayInput['mode'], stationIds: string[], showAll = false) =>
      collapseSeedKey(cardId, resolveGroupDisplay(GROUPS, STATIONS, input(mode, stationIds), showAll));

    // Same card and choice: the key is stable, so re-renders and reloads of the card keep manual toggles.
    expect(key('card-1', 'HIGHLIGHT', ['tiki'])).toBe(key('card-1', 'HIGHLIGHT', ['tiki']));
    // The order of the chosen ids does not matter.
    expect(key('card-1', 'HIGHLIGHT', ['tiki', 'tresen'])).toBe(key('card-1', 'HIGHLIGHT', ['tresen', 'tiki']));

    // Another card, mode, station or "show all" seeds again.
    const base = key('card-1', 'HIGHLIGHT', ['tiki']);
    expect(key('card-2', 'HIGHLIGHT', ['tiki'])).not.toBe(base);
    expect(key('card-1', 'ONLY', ['tiki'])).not.toBe(base);
    expect(key('card-1', 'HIGHLIGHT', ['tresen'])).not.toBe(base);
    expect(key('card-1', 'ONLY', ['tiki'], true)).not.toBe(key('card-1', 'ONLY', ['tiki']));

    // ALL never re-seeds between cards: the state is kept as before stations existed.
    expect(key('card-1', 'ALL', [])).toBe('ALL');
    expect(key('card-2', 'ALL', ['tiki'])).toBe('ALL');
    expect(key(undefined, 'ALL', [])).toBe('ALL');
    expect(key('card-1', 'ONLY', ['deleted-station'])).toBe('ALL');
  });
});

describe('stationNameKey', () => {
  it('ignores case, outer whitespace and the unicode form', () => {
    expect(stationNameKey('  Tresen ')).toBe(stationNameKey('TRESEN'));
    expect(stationNameKey('Café')).toBe(stationNameKey('Café'));
    expect(stationNameKey('Tresen 1')).not.toBe(stationNameKey('Tresen1'));
  });
});
