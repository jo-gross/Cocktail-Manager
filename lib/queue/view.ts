/**
 * Filtering and grouping of the bar queue panel (pure, browser-safe).
 *
 * "Own" entries are those the signed-in person, or this bar device, queued or is making; on a bar device also those
 * queued for it ("Für"). "My station" are the entries queued for one of the stations of the person's choice or of the
 * device, and on a device those queued for the device. Rows merge identical entries (same cocktail, notes and target);
 * a row acts on its oldest entry (`queueItemId`).
 */
import _ from 'lodash';
import type { QueueActorDto, QueueItemDto, QueueTargetDeviceDto } from '@lib/schemas/queue';
import { queueActorKey } from '@lib/queue/actors';

export const QUEUE_FILTERS = ['ALL', 'MINE_FIRST', 'MINE_ONLY', 'STATION'] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];

/** `ALPHABETIC`/`NONE` are the account-wide setting; `ORIGIN` is chosen per workspace in this browser. */
export const QUEUE_GROUPINGS = ['ALPHABETIC', 'NONE', 'ORIGIN'] as const;
export type QueueGrouping = (typeof QUEUE_GROUPINGS)[number];

/**
 * Who "own" refers to: the signed-in person, or on a bar device its operator (while the bar attributes profiles) or the
 * device itself. `deviceId` is set on a bar device: entries queued for it count as its own and as its station's.
 */
export type QueueSelf = Pick<QueueActorDto, 'kind' | 'id'> & { deviceId?: string };

export interface QueueRow {
  /** Stable key of the row (its oldest entry). */
  key: string;
  /** The entry "done" and "reject" act on: the oldest of the row. */
  queueItemId: string;
  queueItemIds: string[];
  cocktailId: string;
  cocktailName: string;
  notes: string | undefined;
  count: number;
  oldestTimestamp: string;
  inProgress: boolean;
  /** Identical entries in the shown queue, for chronological rows (undefined otherwise). */
  total: number | undefined;
  /**
   * Distinct known origins of the row's entries. Entries of unknown origin (from before the upgrade, or added with the
   * master key) add none, so their row shows no badge; only the "Herkunft" grouping names them, as a section.
   */
  origins: QueueActorDto[];
  /** Distinct people making the row's entries. */
  inProgressBy: QueueActorDto[];
  /** Where the row's entries go ("Für"; they share it): a station, a bar device, or neither. */
  stationId: string | undefined;
  targetDevice: QueueTargetDeviceDto | undefined;
}

export interface QueueSection {
  key: string;
  /** Section heading: `mine`/`others` for "own first", an origin for "by origin", none for a single plain list. */
  kind: 'all' | 'mine' | 'others' | 'origin';
  origin?: QueueActorDto | null;
  rows: QueueRow[];
}

export interface QueueView {
  inProgress: QueueSection[];
  waiting: QueueSection[];
  /** Entries shown after filtering (the panel hides when the whole queue is empty, not when the filter is). */
  shownCount: number;
}

function sameActor(actor: QueueActorDto | null | undefined, self: QueueSelf | null | undefined): boolean {
  return !!actor && !!self && actor.kind === self.kind && actor.id === self.id;
}

/** Whether the entry was queued for the bar device of `self` ("Für"); never for persons. */
export function isTargetedQueueItem(item: QueueItemDto, self: QueueSelf | null | undefined): boolean {
  return !!self?.deviceId && item.targetDevice?.id === self.deviceId;
}

/** Whether the entry was queued or is being made by `self`, or (on a bar device) was queued for the device. */
export function isOwnQueueItem(item: QueueItemDto, self: QueueSelf | null | undefined): boolean {
  return sameActor(item.origin, self) || sameActor(item.inProgressBy, self) || isTargetedQueueItem(item, self);
}

/** Whether the entry was queued for one of `stationIds`, or (on a bar device) for the device of `self`. */
export function isStationQueueItem(item: QueueItemDto, stationIds: readonly string[], self?: QueueSelf | null): boolean {
  return (!!item.stationId && stationIds.includes(item.stationId)) || isTargetedQueueItem(item, self);
}

/** `STATION` without stations shows everything (the panel offers it only with stations). */
export function filterQueue(
  items: readonly QueueItemDto[],
  filter: QueueFilter,
  self: QueueSelf | null | undefined,
  stationIds: readonly string[] = [],
): QueueItemDto[] {
  if (filter === 'MINE_ONLY') return items.filter((item) => isOwnQueueItem(item, self));
  if (filter === 'STATION' && stationIds.length > 0) return items.filter((item) => isStationQueueItem(item, stationIds, self));
  return [...items];
}

function notesKey(notes: string | null | undefined): string {
  return notes ? notes : '';
}

function uniqueActors<T extends QueueActorDto | null>(actors: T[]): T[] {
  return _.uniqBy(actors, (actor) => queueActorKey(actor));
}

function toRow(entries: QueueItemDto[], inProgress: boolean, total?: number): QueueRow {
  const sorted = _.sortBy(entries, ['createdAt', 'id']);
  const first = sorted[0];
  return {
    key: first.id,
    queueItemId: first.id,
    queueItemIds: sorted.map((entry) => entry.id),
    cocktailId: first.cocktail.id,
    cocktailName: first.cocktail.name,
    notes: first.notes || undefined,
    count: sorted.length,
    oldestTimestamp: first.createdAt,
    inProgress,
    total,
    origins: uniqueActors(sorted.flatMap((entry) => (entry.origin ? [entry.origin] : []))),
    inProgressBy: uniqueActors(sorted.flatMap((entry) => (entry.inProgressBy ? [entry.inProgressBy] : []))),
    stationId: first.stationId,
    targetDevice: first.targetDevice,
  };
}

/** Where an entry goes, as part of the row identity: entries for another station or device get their own row. */
function targetKey(entry: QueueItemDto): string {
  return entry.targetDevice ? `device:${entry.targetDevice.id}` : entry.stationId ? `station:${entry.stationId}` : '';
}

const sameCocktail = (entry: QueueItemDto) => `${entry.cocktail.id}||${notesKey(entry.notes)}||${targetKey(entry)}`;

/** Identical entries merged into one row each, sorted by cocktail name (then notes, then the oldest entry). */
export function groupAlphabetically(entries: readonly QueueItemDto[], inProgress: boolean): QueueRow[] {
  return _.sortBy(
    Object.values(_.groupBy(entries, sameCocktail)).map((group) => toRow(group, inProgress)),
    [(row) => row.cocktailName.toLowerCase(), (row) => row.notes ?? '', 'oldestTimestamp'],
  );
}

/** Identical entries merged into one row each, oldest row first. */
export function groupByOldest(entries: readonly QueueItemDto[], inProgress: boolean): QueueRow[] {
  return _.sortBy(
    Object.values(_.groupBy(entries, sameCocktail)).map((group) => toRow(group, inProgress)),
    ['oldestTimestamp', 'queueItemId'],
  );
}

/** Oldest first; only directly consecutive identical entries merge. `total` counts identical entries in `all`. */
export function groupChronologically(entries: readonly QueueItemDto[], all: readonly QueueItemDto[]): QueueRow[] {
  const totals = _.countBy(all, sameCocktail);
  const rows: QueueItemDto[][] = [];
  for (const entry of _.sortBy(entries, ['createdAt', 'id'])) {
    const last = rows[rows.length - 1];
    if (last && sameCocktail(last[0]) === sameCocktail(entry)) last.push(entry);
    else rows.push([entry]);
  }
  return rows.map((group) => toRow(group, false, totals[sameCocktail(group[0])]));
}

/** One section per origin, the origin with the oldest waiting entry first; `self` first when `ownFirst`. */
export function groupByOrigin(entries: readonly QueueItemDto[], self: QueueSelf | null | undefined, ownFirst: boolean): QueueSection[] {
  const sections = Object.values(_.groupBy(entries, (entry) => queueActorKey(entry.origin))).map<QueueSection>((group) => ({
    key: `origin:${queueActorKey(group[0].origin)}`,
    kind: 'origin',
    origin: group[0].origin ?? null,
    rows: groupByOldest(group, false),
  }));
  return _.sortBy(sections, [(section) => (ownFirst && sameActor(section.origin, self) ? 0 : 1), (section) => section.rows[0]?.oldestTimestamp ?? '']);
}

function splitOwn(entries: readonly QueueItemDto[], self: QueueSelf | null | undefined, build: (part: QueueItemDto[]) => QueueRow[]): QueueSection[] {
  const [mine, others] = _.partition(entries, (entry) => isOwnQueueItem(entry, self));
  return [
    { key: 'mine', kind: 'mine' as const, rows: build(mine) },
    { key: 'others', kind: 'others' as const, rows: build(others) },
  ].filter((section) => section.rows.length > 0);
}

/** The panel content for the chosen filter and grouping. */
export function buildQueueView(
  items: readonly QueueItemDto[],
  options: { filter: QueueFilter; grouping: QueueGrouping; self: QueueSelf | null | undefined; stationIds?: readonly string[] },
): QueueView {
  const { filter, grouping, self, stationIds = [] } = options;
  const shown = filterQueue(items, filter, self, stationIds);
  const [inProgressEntries, waitingEntries] = _.partition(shown, (item) => item.inProgress);
  const ownFirst = filter === 'MINE_FIRST';

  const inProgress: QueueSection[] = ownFirst
    ? splitOwn(inProgressEntries, self, (part) => groupAlphabetically(part, true))
    : [{ key: 'all', kind: 'all', rows: groupAlphabetically(inProgressEntries, true) }];

  let waiting: QueueSection[];
  if (grouping === 'ORIGIN') {
    waiting = groupByOrigin(waitingEntries, self, ownFirst);
  } else {
    const build = (part: QueueItemDto[]) => (grouping === 'ALPHABETIC' ? groupAlphabetically(part, false) : groupChronologically(part, shown));
    waiting = ownFirst ? splitOwn(waitingEntries, self, build) : [{ key: 'all', kind: 'all', rows: build(waitingEntries) }];
  }

  return { inProgress, waiting, shownCount: shown.length };
}
