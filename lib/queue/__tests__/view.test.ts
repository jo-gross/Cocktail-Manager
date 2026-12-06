import { describe, expect, it } from 'vitest';
import type { QueueActorDto, QueueItemDto } from '@lib/schemas/queue';
import { buildQueueView, filterQueue, groupByOrigin, groupChronologically, isOwnQueueItem, isStationQueueItem, isTargetedQueueItem } from '../view';

const anna: QueueActorDto = { kind: 'user', id: 'anna', name: 'Anna', color: '#1d4ed8' };
const ben: QueueActorDto = { kind: 'user', id: 'ben', name: 'Ben', color: '#047857' };
const self = { kind: 'user' as const, id: 'anna' };

let counter = 0;
function item(cocktail: string, overrides: Partial<QueueItemDto> = {}): QueueItemDto {
  counter++;
  return {
    id: overrides.id ?? `q${String(counter).padStart(3, '0')}`,
    cocktail: { id: cocktail.toLowerCase(), name: cocktail },
    notes: null,
    inProgress: false,
    createdAt: `2026-11-20T10:${String(counter).padStart(2, '0')}:00.000Z`,
    origin: null,
    inProgressBy: null,
    inProgressAt: null,
    ...overrides,
  };
}

describe('own entries', () => {
  it('counts entries the person queued or is making', () => {
    expect(isOwnQueueItem(item('Mojito', { origin: anna }), self)).toBe(true);
    expect(isOwnQueueItem(item('Mojito', { origin: ben, inProgress: true, inProgressBy: anna }), self)).toBe(true);
    expect(isOwnQueueItem(item('Mojito', { origin: ben }), self)).toBe(false);
    expect(isOwnQueueItem(item('Mojito', { origin: null }), self)).toBe(false);
    expect(isOwnQueueItem(item('Mojito', { origin: anna }), null)).toBe(false);
    expect(isOwnQueueItem(item('Mojito', { origin: { ...anna, kind: 'device' } }), self)).toBe(false);
  });

  it('"Nur eigene" keeps only own entries, the other filters keep all', () => {
    const items = [item('Mojito', { origin: anna }), item('Mojito', { origin: ben }), item('Daiquiri')];
    expect(filterQueue(items, 'MINE_ONLY', self).map((entry) => entry.origin?.id)).toEqual(['anna']);
    expect(filterQueue(items, 'ALL', self)).toHaveLength(3);
    expect(filterQueue(items, 'MINE_FIRST', self)).toHaveLength(3);
  });
});

describe('bar devices', () => {
  const tresen: QueueActorDto = { kind: 'device', id: 'dev1', name: 'Tresen', color: '#7c3aed' };
  const deviceSelf = { kind: 'device' as const, id: 'dev1' };

  it('counts what the device queued or is making as its own, never a person with the same id', () => {
    expect(isOwnQueueItem(item('Mojito', { origin: tresen }), deviceSelf)).toBe(true);
    expect(isOwnQueueItem(item('Mojito', { origin: anna, inProgress: true, inProgressBy: tresen }), deviceSelf)).toBe(true);
    expect(isOwnQueueItem(item('Mojito', { origin: { ...anna, id: 'dev1' } }), deviceSelf)).toBe(false);
    expect(isOwnQueueItem(item('Mojito', { origin: tresen }), self)).toBe(false);
  });
});

describe('"Meine Station"', () => {
  const items = [item('Mojito', { stationId: 'bar' }), item('Mojito', { stationId: 'terrace' }), item('Daiquiri')];

  it('keeps the entries queued for one of the stations', () => {
    expect(isStationQueueItem(items[0], ['bar'])).toBe(true);
    expect(isStationQueueItem(items[2], ['bar'])).toBe(false);
    expect(filterQueue(items, 'STATION', self, ['bar']).map((entry) => entry.stationId)).toEqual(['bar']);
    expect(filterQueue(items, 'STATION', self, ['terrace', 'bar'])).toHaveLength(2);
  });

  it('shows everything without stations', () => {
    expect(filterQueue(items, 'STATION', self, [])).toHaveLength(3);
    expect(filterQueue(items, 'STATION', self)).toHaveLength(3);
  });

  it('applies in the panel view, rows and sections as with "Alle"', () => {
    const view = buildQueueView(items, { filter: 'STATION', grouping: 'ALPHABETIC', self, stationIds: ['bar'] });
    expect(view.waiting.flatMap((section) => section.rows.map((row) => [row.cocktailName, row.count]))).toEqual([['Mojito', 1]]);
  });
});

describe('targets ("Für")', () => {
  const service: QueueActorDto = { kind: 'device', id: 'dev-service', name: 'Service', color: '#047857' };
  const tresen1 = { kind: 'device' as const, id: 'dev-t1', deviceId: 'dev-t1' };
  const tresen2 = { kind: 'device' as const, id: 'dev-t2', deviceId: 'dev-t2' };
  const forTresen = item('Mojito', { origin: service, stationId: 'st-tresen' });
  const forTresen2 = item('Daiquiri', { origin: service, targetDevice: { id: 'dev-t2', name: 'Tresen 2' } });
  const forAll = item('Gimlet', { origin: service });
  const items = [forTresen, forTresen2, forAll];

  it('an entry queued for a device belongs to that device only, never to a person', () => {
    expect(isTargetedQueueItem(forTresen2, tresen2)).toBe(true);
    expect(isTargetedQueueItem(forTresen2, tresen1)).toBe(false);
    expect(isTargetedQueueItem(forTresen, tresen2)).toBe(false);
    // A person with the id of the device (ids never collide, but the kind decides anyway).
    expect(isTargetedQueueItem(forTresen2, { kind: 'user', id: 'dev-t2' })).toBe(false);
    expect(isTargetedQueueItem(forTresen2, null)).toBe(false);
  });

  it('"Meine Station" shows the entries for my stations or for this device', () => {
    const shown = (self: typeof tresen1) => filterQueue(items, 'STATION', self, ['st-tresen']).map((entry) => entry.cocktail.name);
    expect(shown(tresen1)).toEqual(['Mojito']);
    expect(shown(tresen2)).toEqual(['Mojito', 'Daiquiri']);
    expect(isStationQueueItem(forTresen2, ['st-tresen'], tresen2)).toBe(true);
    expect(isStationQueueItem(forTresen2, ['st-tresen'])).toBe(false);
    // Persons see the entries for their stations, as before.
    expect(filterQueue(items, 'STATION', self, ['st-tresen']).map((entry) => entry.cocktail.name)).toEqual(['Mojito']);
  });

  it('"own" on a device includes the entries queued for it, with or without an attributed operator', () => {
    expect(filterQueue(items, 'MINE_ONLY', tresen2).map((entry) => entry.cocktail.name)).toEqual(['Daiquiri']);
    expect(filterQueue(items, 'MINE_ONLY', tresen1)).toEqual([]);
    expect(filterQueue(items, 'MINE_ONLY', { kind: 'profile', id: 'p-mia', deviceId: 'dev-t2' }).map((entry) => entry.cocktail.name)).toEqual(['Daiquiri']);
    // The device that queued them still has all of them as its own.
    expect(filterQueue(items, 'MINE_ONLY', { kind: 'device', id: 'dev-service', deviceId: 'dev-service' })).toHaveLength(3);
    // Persons: unchanged, an entry for a device is not theirs.
    expect(isOwnQueueItem(forTresen2, self)).toBe(false);

    const view = buildQueueView(items, { filter: 'MINE_FIRST', grouping: 'ALPHABETIC', self: tresen2 });
    expect(view.waiting.map((section) => [section.kind, section.rows.map((row) => row.cocktailName)])).toEqual([
      ['mine', ['Daiquiri']],
      ['others', ['Gimlet', 'Mojito']],
    ]);
  });

  it('"Alle" shows every entry, also those without a target', () => {
    expect(filterQueue(items, 'ALL', tresen1)).toHaveLength(3);
  });

  it('rows carry their target and keep entries for other targets apart', () => {
    const mojitoForTresen2 = item('Mojito', { origin: service, targetDevice: { id: 'dev-t2', name: 'Tresen 2' } });
    const mojitoForAll = item('Mojito', { origin: service });
    const mojitoForTresenAgain = item('Mojito', { origin: anna, stationId: 'st-tresen' });
    const view = buildQueueView([forTresen, mojitoForTresen2, mojitoForAll, mojitoForTresenAgain], { filter: 'ALL', grouping: 'ALPHABETIC', self });
    expect(view.waiting[0].rows.map((row) => [row.count, row.stationId ?? null, row.targetDevice?.name ?? null, row.queueItemId])).toEqual([
      [2, 'st-tresen', null, forTresen.id],
      [1, null, 'Tresen 2', mojitoForTresen2.id],
      [1, null, null, mojitoForAll.id],
    ]);
    // Chronological rows count identical entries for the same target only.
    expect(
      groupChronologically([forTresen, mojitoForTresenAgain], [forTresen, mojitoForTresen2, mojitoForTresenAgain]).map((row) => [row.count, row.total]),
    ).toEqual([[2, 2]]);
  });
});

describe('buildQueueView', () => {
  const mojitoAnna = item('Mojito', { origin: anna });
  const mojitoBen = item('Mojito', { origin: ben });
  const daiquiriBen = item('Daiquiri', { origin: ben });
  const mojitoAnna2 = item('Mojito', { origin: anna });
  const makingBen = item('Gimlet', { origin: anna, inProgress: true, inProgressBy: ben });
  const makingAnna = item('Gimlet', { origin: ben, inProgress: true, inProgressBy: anna });
  const items = [mojitoAnna, mojitoBen, daiquiriBen, mojitoAnna2, makingBen, makingAnna];

  it('"Alle" with A–Z merges identical entries and acts on the oldest', () => {
    const view = buildQueueView(items, { filter: 'ALL', grouping: 'ALPHABETIC', self });
    expect(view.waiting).toHaveLength(1);
    const rows = view.waiting[0].rows;
    expect(rows.map((row) => [row.cocktailName, row.count])).toEqual([
      ['Daiquiri', 1],
      ['Mojito', 3],
    ]);
    expect(rows[1].queueItemId).toBe(mojitoAnna.id);
    expect(rows[1].origins.map((origin) => origin.id)).toEqual(['anna', 'ben']);
    expect(view.inProgress[0].rows).toHaveLength(1);
    expect(view.inProgress[0].rows[0].inProgressBy.map((actor) => actor.id)).toEqual(['ben', 'anna']);
    expect(view.shownCount).toBe(6);
  });

  it('"Nur eigene" acts on the own entry, never on an identical foreign one', () => {
    const view = buildQueueView(items, { filter: 'MINE_ONLY', grouping: 'ALPHABETIC', self });
    const mojito = view.waiting[0].rows.find((row) => row.cocktailName === 'Mojito')!;
    expect(mojito.count).toBe(2);
    expect(mojito.queueItemIds).toEqual([mojitoAnna.id, mojitoAnna2.id]);
    expect(view.waiting[0].rows.some((row) => row.cocktailName === 'Daiquiri')).toBe(false);
    // Anna queued one Gimlet and makes the other: both are hers.
    expect(view.inProgress[0].rows[0].count).toBe(2);
  });

  it('"Eigene zuerst" puts own rows in their own section before the others', () => {
    const view = buildQueueView(items, { filter: 'MINE_FIRST', grouping: 'NONE', self });
    expect(view.waiting.map((section) => section.kind)).toEqual(['mine', 'others']);
    expect(view.waiting[0].rows.every((row) => row.origins.every((origin) => origin.id === 'anna'))).toBe(true);
    expect(view.waiting[1].rows.map((row) => row.queueItemId)).toEqual([mojitoBen.id, daiquiriBen.id]);
    // Anna queued one Gimlet and makes the other: both are hers.
    expect(view.inProgress.map((section) => section.kind)).toEqual(['mine']);
    expect(view.inProgress[0].rows[0]).toMatchObject({ count: 2, queueItemId: makingBen.id });

    const benView = buildQueueView(items, { filter: 'MINE_FIRST', grouping: 'NONE', self: { kind: 'user', id: 'ben' } });
    expect(benView.waiting[0].rows.map((row) => row.queueItemId)).toEqual([mojitoBen.id, daiquiriBen.id]);
  });

  it('lists only known origins per row: entries of unknown origin add no badge', () => {
    const view = buildQueueView([mojitoAnna, item('Mojito'), item('Daiquiri')], { filter: 'ALL', grouping: 'ALPHABETIC', self });
    expect(view.waiting[0].rows.map((row) => [row.cocktailName, row.count, row.origins.map((origin) => origin.id)])).toEqual([
      ['Daiquiri', 1, []],
      ['Mojito', 2, ['anna']],
    ]);
  });

  it('omits empty sections', () => {
    const view = buildQueueView([mojitoBen], { filter: 'MINE_FIRST', grouping: 'ALPHABETIC', self });
    expect(view.waiting.map((section) => section.kind)).toEqual(['others']);
    expect(view.inProgress).toEqual([]);
  });

  it('groups by origin, oldest origin first, unknown origins in their own section', () => {
    const unknown = item('Negroni');
    const sections = groupByOrigin([mojitoBen, mojitoAnna, unknown, mojitoAnna2], self, false);
    expect(sections.map((section) => section.origin?.id ?? null)).toEqual(['anna', 'ben', null]);
    expect(sections[0].rows).toEqual([expect.objectContaining({ cocktailName: 'Mojito', count: 2, queueItemId: mojitoAnna.id })]);
    // The section names the unknown origin; its rows carry no badge.
    expect(sections[2].rows.map((row) => row.origins)).toEqual([[]]);

    const ownFirst = groupByOrigin([mojitoBen, unknown, mojitoAnna2], self, true);
    expect(ownFirst[0].origin?.id).toBe('anna');
  });

  it('chronological rows only merge consecutive identical entries and count identical ones', () => {
    const rows = groupChronologically([mojitoAnna, mojitoBen, daiquiriBen, mojitoAnna2], items);
    expect(rows.map((row) => [row.cocktailName, row.count, row.total])).toEqual([
      ['Mojito', 2, 3],
      ['Daiquiri', 1, 1],
      ['Mojito', 1, 3],
    ]);
  });

  it('keeps entries with different notes apart', () => {
    const withNote = item('Mojito', { notes: 'no ice', origin: anna });
    const view = buildQueueView([mojitoAnna, withNote], { filter: 'ALL', grouping: 'ALPHABETIC', self });
    expect(view.waiting[0].rows.map((row) => row.notes ?? null)).toEqual([null, 'no ice']);
  });
});
