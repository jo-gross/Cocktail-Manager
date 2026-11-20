/**
 * Queue panel preferences per person and workspace in this browser (localStorage). Pure module: the storage is
 * passed in. Not a `UserSetting`, which applies to the person on every device and in every workspace.
 */
import { QUEUE_FILTERS, type QueueFilter } from '@lib/queue/view';

export interface QueueViewPrefs {
  filter: QueueFilter;
  /** "Nach Herkunft gruppieren" overrides the account-wide A–Z/chronological grouping. */
  groupByOrigin: boolean;
}

export const DEFAULT_QUEUE_VIEW_PREFS: QueueViewPrefs = { filter: 'ALL', groupByOrigin: false };

export type QueueViewPrefsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function queueViewPrefsKey(userId: string, workspaceId: string): string {
  return `cm.queueView.${userId}.${workspaceId}`;
}

/** Stored preferences; missing, unreadable or invalid values fall back to the defaults. */
export function readQueueViewPrefs(storage: QueueViewPrefsStorage | null | undefined, userId: string, workspaceId: string): QueueViewPrefs {
  try {
    const parsed = JSON.parse(storage?.getItem(queueViewPrefsKey(userId, workspaceId)) ?? '{}') as Partial<Record<keyof QueueViewPrefs, unknown>>;
    return {
      filter: QUEUE_FILTERS.includes(parsed.filter as QueueFilter) ? (parsed.filter as QueueFilter) : DEFAULT_QUEUE_VIEW_PREFS.filter,
      groupByOrigin: parsed.groupByOrigin === true,
    };
  } catch {
    return DEFAULT_QUEUE_VIEW_PREFS;
  }
}

export function writeQueueViewPrefs(storage: QueueViewPrefsStorage | null | undefined, userId: string, workspaceId: string, prefs: QueueViewPrefs): void {
  try {
    storage?.setItem(queueViewPrefsKey(userId, workspaceId), JSON.stringify(prefs));
  } catch {
    // Storage full or blocked: the choice lasts until the page is reloaded.
  }
}
