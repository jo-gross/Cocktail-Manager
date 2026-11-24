/**
 * Where new queue entries go ("Für", docs/DEVICES.md): a station of the bar, one bar device, or no target ("Alle").
 * Pure module (browser-safe): the storage is passed in.
 *
 * The default is the own station (the first station of a device, the first station a person chose), else no target.
 * The browser remembers the last choice per workspace (localStorage); a remembered target that no longer exists
 * (station deleted, device revoked or expired) falls back to the default. Bars without stations and active devices
 * offer no choice and send no target, exactly as before.
 */
import type { QueueAddInput, QueueTargetsDto } from '@lib/schemas/queue';

export type QueueTarget = { kind: 'none' } | { kind: 'station'; id: string } | { kind: 'device'; id: string };

export const NO_QUEUE_TARGET: QueueTarget = { kind: 'none' };

/** Target fields of a `POST queue/add` body. */
export type QueueTargetFields = Pick<QueueAddInput, 'stationId' | 'targetDeviceId'>;

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'setItem'>;

export function queueTargetKey(workspaceId: string): string {
  return `cm.queueTarget.${workspaceId}`;
}

/** A stored or encoded target (`none`, `station:<id>`, `device:<id>`); anything else is no choice (null). */
export function parseQueueTarget(raw: string | null | undefined): QueueTarget | null {
  if (raw === 'none') return NO_QUEUE_TARGET;
  const match = /^(station|device):(.{1,100})$/.exec(raw ?? '');
  return match ? { kind: match[1] as 'station' | 'device', id: match[2]! } : null;
}

/** The value a target is stored as (and the value of its option in the "Für" select). */
export function encodeQueueTarget(target: QueueTarget): string {
  return target.kind === 'none' ? 'none' : `${target.kind}:${target.id}`;
}

export function sameQueueTarget(a: QueueTarget, b: QueueTarget): boolean {
  return encodeQueueTarget(a) === encodeQueueTarget(b);
}

/** The remembered choice of this browser for the workspace, or null without one. */
export function readQueueTarget(storage: ReadStorage | null | undefined, workspaceId: string): QueueTarget | null {
  try {
    return parseQueueTarget(storage?.getItem(queueTargetKey(workspaceId)));
  } catch {
    // Storage blocked (private mode, policy): behave as if nothing was chosen.
    return null;
  }
}

export function writeQueueTarget(storage: WriteStorage | null | undefined, workspaceId: string, target: QueueTarget): void {
  try {
    storage?.setItem(queueTargetKey(workspaceId), encodeQueueTarget(target));
  } catch {
    // Not persisted; the choice still applies in this tab until the page is left.
  }
}

/** Whether the bar offers a choice: it has stations or active devices. */
export function hasQueueTargets(targets: QueueTargetsDto | null | undefined): targets is QueueTargetsDto {
  return !!targets && (targets.stations.length > 0 || targets.devices.length > 0);
}

/** Whether `target` can be chosen in the bar right now ("Alle" always can). */
export function queueTargetExists(target: QueueTarget, targets: QueueTargetsDto): boolean {
  if (target.kind === 'station') return targets.stations.some((station) => station.id === target.id);
  if (target.kind === 'device') return targets.devices.some((device) => device.id === target.id);
  return true;
}

/** The default: the own station when the bar still has it, else no target. */
export function defaultQueueTarget(ownStationId: string | null | undefined, targets: QueueTargetsDto): QueueTarget {
  const own: QueueTarget | null = ownStationId ? { kind: 'station', id: ownStationId } : null;
  return own && queueTargetExists(own, targets) ? own : NO_QUEUE_TARGET;
}

/** The remembered choice while it exists in the bar, else the default. */
export function resolveQueueTarget(remembered: QueueTarget | null, ownStationId: string | null | undefined, targets: QueueTargetsDto): QueueTarget {
  return remembered && queueTargetExists(remembered, targets) ? remembered : defaultQueueTarget(ownStationId, targets);
}

/** Body fields for a chosen target; "Alle" sends `stationId: null`, so a device does not fall back to its station. */
export function queueTargetFields(target: QueueTarget): QueueTargetFields {
  if (target.kind === 'station') return { stationId: target.id };
  if (target.kind === 'device') return { targetDeviceId: target.id };
  return { stationId: null };
}

/**
 * "Wie Karte" in the order view: every cocktail goes to the station of the card group it was picked from. The browser
 * remembers per workspace whether the order view follows the card (the default while the card has stations) or the
 * chosen target.
 */
export function queueTargetFollowsCardKey(workspaceId: string): string {
  return `cm.queueTargetFollowsCard.${workspaceId}`;
}

/** Whether the order view follows the card; true unless a target was chosen explicitly. */
export function readFollowsCard(storage: ReadStorage | null | undefined, workspaceId: string): boolean {
  try {
    return storage?.getItem(queueTargetFollowsCardKey(workspaceId)) !== 'false';
  } catch {
    return true;
  }
}

export function writeFollowsCard(storage: WriteStorage | null | undefined, workspaceId: string, follows: boolean): void {
  try {
    storage?.setItem(queueTargetFollowsCardKey(workspaceId), follows ? 'true' : 'false');
  } catch {
    // Not persisted; the choice still applies until the page is left.
  }
}

/**
 * Body fields of one cocktail of an order. Following the card, a cocktail picked from a card group with a station goes
 * to that station; any other cocktail goes to the default target (the own station). Otherwise the chosen target
 * applies to every cocktail.
 */
export function orderItemTargetFields(options: {
  followsCard: boolean;
  cardStationId: string | null | undefined;
  chosen: QueueTargetFields;
  fallback: QueueTargetFields;
}): QueueTargetFields {
  const { followsCard, cardStationId, chosen, fallback } = options;
  if (!followsCard) return chosen;
  return cardStationId ? { stationId: cardStationId } : fallback;
}

export type ResolvedQueueTarget =
  { kind: 'station'; station: QueueTargetsDto['stations'][number] } | { kind: 'device'; device: QueueTargetsDto['devices'][number] } | null;

/** The station or device that body fields point at (for a marker in the order summary); null for "Alle" or unknown. */
export function resolveTargetFields(fields: QueueTargetFields, targets: QueueTargetsDto | null): ResolvedQueueTarget {
  if (!targets) return null;
  if (fields.stationId) {
    const station = targets.stations.find((entry) => entry.id === fields.stationId);
    return station ? { kind: 'station', station } : null;
  }
  if (fields.targetDeviceId) {
    const device = targets.devices.find((entry) => entry.id === fields.targetDeviceId);
    return device ? { kind: 'device', device } : null;
  }
  return null;
}

/**
 * Body fields of a new entry. With the targets of the bar: the chosen target, or nothing in a bar without stations and
 * active devices. While they are unknown (not loaded yet, or the request failed): a remembered choice as it is (the
 * server checks it), else what was sent before targets existed: a person's own station, nothing for a device (the
 * server records its first station).
 */
export function queueAddTargetFields(options: {
  targets: QueueTargetsDto | null;
  remembered: QueueTarget | null;
  ownStationId: string | null | undefined;
  isDevice: boolean;
}): QueueTargetFields {
  const { targets, remembered, ownStationId, isDevice } = options;
  if (targets) return hasQueueTargets(targets) ? queueTargetFields(resolveQueueTarget(remembered, ownStationId, targets)) : {};
  if (remembered) return queueTargetFields(remembered);
  return !isDevice && ownStationId ? { stationId: ownStationId } : {};
}
