/**
 * Where new queue entries go ("Für", lib/queue/target.ts), shared by every add button of a tab (browser only): the
 * targets of a workspace are loaded once, not once per cocktail card, and the remembered choice of this browser is the
 * same in the order view, the add dialog and the quick add buttons. Read both with `useSyncExternalStore`
 * (components/queue/useQueueTarget.ts).
 */
import { getQueueTargets } from '@lib/network/queue';
import type { QueueTargetsDto } from '@lib/schemas/queue';
import { queueTargetKey, readQueueTarget, writeQueueTarget, type QueueTarget } from './target';

/** Loaded targets serve the quick add buttons this long; the "Für" select loads them again whenever it opens. */
export const QUEUE_TARGETS_MAX_AGE_MS = 5 * 60_000;

const STORAGE_PREFIX = queueTargetKey('');

const loaded = new Map<string, { targets: QueueTargetsDto; loadedAt: number }>();
const pending = new Map<string, Promise<void>>();
/** The remembered choice per workspace as this tab knows it: read from the storage once, then kept current. */
const remembered = new Map<string, QueueTarget | null>();
const listeners = new Set<() => void>();

const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

function notify() {
  for (const listener of listeners) listener();
}

/** Another tab changed (or cleared) the remembered choice. */
function onStorage(event: StorageEvent) {
  if (event.key === null) remembered.clear();
  else if (event.key.startsWith(STORAGE_PREFIX)) remembered.delete(event.key.slice(STORAGE_PREFIX.length));
  else return;
  notify();
}

export function subscribeQueueTargets(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** The loaded targets of the workspace, or null while unknown. */
export function queueTargetsSnapshot(workspaceId: string): QueueTargetsDto | null {
  return loaded.get(workspaceId)?.targets ?? null;
}

/**
 * Loads the targets unless they were loaded within `maxAgeMs`; concurrent calls share one request. A failed request
 * keeps what is known (the next call tries again) and alerts nobody: queueing works without targets, as before.
 */
export function loadQueueTargets(workspaceId: string, maxAgeMs = QUEUE_TARGETS_MAX_AGE_MS): Promise<void> {
  const entry = loaded.get(workspaceId);
  if (entry && Date.now() - entry.loadedAt < maxAgeMs) return Promise.resolve();
  const running = pending.get(workspaceId);
  if (running) return running;
  const request = getQueueTargets(workspaceId)
    .then((targets) => {
      loaded.set(workspaceId, { targets, loadedAt: Date.now() });
      notify();
    })
    .catch((error) => console.debug('Queue targets could not be loaded', error))
    .finally(() => pending.delete(workspaceId));
  pending.set(workspaceId, request);
  return request;
}

/** The remembered choice of this browser for the workspace, or null without one. */
export function rememberedQueueTarget(workspaceId: string): QueueTarget | null {
  if (!remembered.has(workspaceId)) remembered.set(workspaceId, readQueueTarget(browserStorage(), workspaceId));
  return remembered.get(workspaceId) ?? null;
}

/** Remembers the choice in this browser; it applies in this tab also when the storage is blocked. */
export function rememberQueueTarget(workspaceId: string, target: QueueTarget): void {
  remembered.set(workspaceId, target);
  writeQueueTarget(browserStorage(), workspaceId, target);
  notify();
}

/** Forgets everything loaded and remembered in this tab (tests). */
export function resetQueueTargetStore(): void {
  loaded.clear();
  pending.clear();
  remembered.clear();
  notify();
}
