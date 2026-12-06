import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATION_PREFERENCE,
  parseStationPreference,
  readStationPreference,
  stationPreferenceKey,
  toStationDisplayInput,
  writeStationPreference,
} from '@lib/stations/stationPreference';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

describe('station preference', () => {
  it('is stored per workspace', () => {
    const storage = memoryStorage();
    writeStationPreference(storage, 'ws-a', { stationIds: ['s1', 's2'], mode: 'HIGHLIGHT' });
    writeStationPreference(storage, 'ws-b', { stationIds: ['s9'], mode: 'ONLY' });

    expect(stationPreferenceKey('ws-a')).not.toBe(stationPreferenceKey('ws-b'));
    expect(readStationPreference(storage, 'ws-a')).toEqual({ stationIds: ['s1', 's2'], mode: 'HIGHLIGHT' });
    expect(readStationPreference(storage, 'ws-b')).toEqual({ stationIds: ['s9'], mode: 'ONLY' });
    expect(readStationPreference(storage, 'ws-c')).toEqual(DEFAULT_STATION_PREFERENCE);
  });

  it('does not store the default choice', () => {
    const storage = memoryStorage();
    writeStationPreference(storage, 'ws', { stationIds: ['s1'], mode: 'ALL' });
    expect(storage.data.size).toBe(1);
    writeStationPreference(storage, 'ws', { stationIds: [], mode: 'ALL' });
    expect(storage.data.size).toBe(0);
  });

  it('falls back to the default for missing or broken values', () => {
    for (const raw of [null, undefined, '', 'not json', 'null', '42', '"text"', '[]']) {
      expect(parseStationPreference(raw)).toEqual(DEFAULT_STATION_PREFERENCE);
    }
    expect(parseStationPreference('{"stationIds":"s1","mode":"SOMETHING"}')).toEqual(DEFAULT_STATION_PREFERENCE);
    expect(parseStationPreference('{"stationIds":["s1",5,null,"","s1","s2"],"mode":"ONLY","extra":true}')).toEqual({ stationIds: ['s1', 's2'], mode: 'ONLY' });
    expect(parseStationPreference(JSON.stringify({ stationIds: Array.from({ length: 80 }, (_, i) => `s${i}`), mode: 'ONLY' })).stationIds).toHaveLength(50);
  });

  it('survives a blocked or missing storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(readStationPreference(blocked, 'ws')).toEqual(DEFAULT_STATION_PREFERENCE);
    expect(() => writeStationPreference(blocked, 'ws', { stationIds: ['s1'], mode: 'ONLY' })).not.toThrow();
    expect(readStationPreference(null, 'ws')).toEqual(DEFAULT_STATION_PREFERENCE);
    expect(() => writeStationPreference(undefined, 'ws', { stationIds: ['s1'], mode: 'ONLY' })).not.toThrow();
  });

  it('personal accounts may always show all groups', () => {
    expect(toStationDisplayInput({ stationIds: ['s1'], mode: 'ONLY' })).toEqual({ stationIds: ['s1'], mode: 'ONLY', allowShowAll: true });
  });
});
