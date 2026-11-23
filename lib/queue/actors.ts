/**
 * Origin and "in progress by" of queue items (pure, browser-safe).
 *
 * An actor is who queued or makes an entry: a person or a bar device, later also a profile. Its colour is derived from
 * the id, so every client shows the same badge colour without storing one.
 */
import type { QueueActorDto, QueueActorKind } from '@lib/schemas/queue';

/** Badge backgrounds with white text; each has a contrast ratio of at least 4.5:1 against white (WCAG AA). */
export const QUEUE_ACTOR_COLORS = [
  '#1d4ed8',
  '#047857',
  '#b91c1c',
  '#6d28d9',
  '#c2410c',
  '#0f766e',
  '#be185d',
  '#155e75',
  '#92400e',
  '#4338ca',
  '#a21caf',
  '#166534',
] as const;

/** FNV-1a (32 bit) — stable across processes and browsers. */
function hash(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function queueActorColor(kind: QueueActorKind, id: string): string {
  return QUEUE_ACTOR_COLORS[hash(`${kind}:${id}`) % QUEUE_ACTOR_COLORS.length];
}

/** A user row (id and name only; never the email) as a queue actor, or null when there is none. */
export function userQueueActor(user: { id: string; name: string | null } | null | undefined): QueueActorDto | null {
  if (!user) return null;
  return { kind: 'user', id: user.id, name: user.name ?? '', color: queueActorColor('user', user.id) };
}

/** A bar device as a queue actor (name from `names`), or null without a device. */
export function deviceQueueActor(deviceId: string | null | undefined, names: ReadonlyMap<string, string>): QueueActorDto | null {
  if (!deviceId) return null;
  return { kind: 'device', id: deviceId, name: names.get(deviceId) ?? '', color: queueActorColor('device', deviceId) };
}

/** Stable key of an actor for grouping and comparisons (`none` for unknown origins). */
export function queueActorKey(actor: Pick<QueueActorDto, 'kind' | 'id'> | null | undefined): string {
  return actor ? `${actor.kind}:${actor.id}` : 'none';
}
