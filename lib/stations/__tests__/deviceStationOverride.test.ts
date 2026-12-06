import { describe, expect, it } from 'vitest';
import { readDeviceStationOverride, writeDeviceStationOverride, type StationPreference } from '@lib/stations/stationPreference';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const base: StationPreference = { stationIds: ['tresen'], mode: 'ALL' };
const own: StationPreference = { stationIds: ['tresen'], mode: 'ONLY' };

describe('station display of a bar device in this browser', () => {
  it('keeps the adjustment per device', () => {
    const storage = memoryStorage();
    writeDeviceStationOverride(storage, 'd1', base, own);
    expect(readDeviceStationOverride(storage, 'd1', base)).toEqual(own);
    expect(readDeviceStationOverride(storage, 'd2', base)).toBeNull();
  });

  it('drops it when a manager changes the device configuration', () => {
    const storage = memoryStorage();
    writeDeviceStationOverride(storage, 'd1', base, own);
    expect(readDeviceStationOverride(storage, 'd1', { stationIds: ['terrasse'], mode: 'ALL' })).toBeNull();
    expect(readDeviceStationOverride(storage, 'd1', { stationIds: ['tresen'], mode: 'HIGHLIGHT' })).toBeNull();
  });

  it('returns to the device default and survives broken or blocked storage', () => {
    const storage = memoryStorage();
    writeDeviceStationOverride(storage, 'd1', base, own);
    writeDeviceStationOverride(storage, 'd1', base, null);
    expect(readDeviceStationOverride(storage, 'd1', base)).toBeNull();
    storage.setItem('cm.stationView.device.d1', '{broken');
    expect(readDeviceStationOverride(storage, 'd1', base)).toBeNull();
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readDeviceStationOverride(blocked, 'd1', base)).toBeNull();
  });
});
