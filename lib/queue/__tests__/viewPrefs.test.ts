import { describe, expect, it } from 'vitest';
import { DEFAULT_QUEUE_VIEW_PREFS, queueViewPrefsKey, readQueueViewPrefs, writeQueueViewPrefs } from '../viewPrefs';

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

describe('queue view preferences', () => {
  it('are stored per user and workspace', () => {
    const storage = memoryStorage();
    writeQueueViewPrefs(storage, 'u1', 'w1', { filter: 'MINE_ONLY', groupByOrigin: true });
    expect(readQueueViewPrefs(storage, 'u1', 'w1')).toEqual({ filter: 'MINE_ONLY', groupByOrigin: true });
    expect(readQueueViewPrefs(storage, 'u1', 'w2')).toEqual(DEFAULT_QUEUE_VIEW_PREFS);
    expect(readQueueViewPrefs(storage, 'u2', 'w1')).toEqual(DEFAULT_QUEUE_VIEW_PREFS);
    expect([...storage.values.keys()]).toEqual([queueViewPrefsKey('u1', 'w1')]);
  });

  it('fall back to the defaults for invalid or unavailable storage', () => {
    const storage = memoryStorage();
    storage.setItem(queueViewPrefsKey('u1', 'w1'), '{"filter":"EVERYTHING","groupByOrigin":"yes"}');
    expect(readQueueViewPrefs(storage, 'u1', 'w1')).toEqual(DEFAULT_QUEUE_VIEW_PREFS);
    storage.setItem(queueViewPrefsKey('u1', 'w1'), 'not json');
    expect(readQueueViewPrefs(storage, 'u1', 'w1')).toEqual(DEFAULT_QUEUE_VIEW_PREFS);
    expect(readQueueViewPrefs(null, 'u1', 'w1')).toEqual(DEFAULT_QUEUE_VIEW_PREFS);
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readQueueViewPrefs(blocked, 'u1', 'w1')).toEqual(DEFAULT_QUEUE_VIEW_PREFS);
    expect(() => writeQueueViewPrefs(blocked, 'u1', 'w1', DEFAULT_QUEUE_VIEW_PREFS)).not.toThrow();
  });
});
