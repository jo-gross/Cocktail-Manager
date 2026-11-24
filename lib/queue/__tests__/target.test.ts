import { describe, expect, it } from 'vitest';
import type { QueueTargetsDto } from '@lib/schemas/queue';
import {
  orderItemTargetFields,
  resolveTargetFields,
  readFollowsCard,
  writeFollowsCard,
  defaultQueueTarget,
  encodeQueueTarget,
  hasQueueTargets,
  NO_QUEUE_TARGET,
  parseQueueTarget,
  queueAddTargetFields,
  queueTargetFields,
  queueTargetKey,
  readQueueTarget,
  resolveQueueTarget,
  sameQueueTarget,
  writeQueueTarget,
} from '../target';

const TARGETS: QueueTargetsDto = {
  stations: [
    { id: 'st-service', name: 'Service', color: '#e5484d' },
    { id: 'st-tresen', name: 'Tresen', color: null },
  ],
  devices: [
    { id: 'dev-1', name: 'Tresen 1' },
    { id: 'dev-2', name: 'Tresen 2' },
  ],
};
const NONE_IN_BAR: QueueTargetsDto = { stations: [], devices: [] };

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

describe('stored choice', () => {
  it('encodes and parses the three kinds; anything else is no choice', () => {
    for (const target of [NO_QUEUE_TARGET, { kind: 'station', id: 'st-1' } as const, { kind: 'device', id: 'dev-1' } as const]) {
      expect(parseQueueTarget(encodeQueueTarget(target))).toEqual(target);
    }
    expect(encodeQueueTarget({ kind: 'device', id: 'dev-1' })).toBe('device:dev-1');
    for (const raw of [null, undefined, '', 'station:', 'user:u1', 'station', '{"kind":"none"}', `device:${'x'.repeat(101)}`]) {
      expect(parseQueueTarget(raw)).toBeNull();
    }
    expect(sameQueueTarget({ kind: 'station', id: 'a' }, { kind: 'station', id: 'a' })).toBe(true);
    expect(sameQueueTarget({ kind: 'station', id: 'a' }, { kind: 'device', id: 'a' })).toBe(false);
  });

  it('is kept per workspace; blocked storage behaves as if nothing was chosen', () => {
    const storage = memoryStorage();
    writeQueueTarget(storage, 'ws-a', { kind: 'device', id: 'dev-2' });
    writeQueueTarget(storage, 'ws-b', NO_QUEUE_TARGET);
    expect(storage.values.get(queueTargetKey('ws-a'))).toBe('device:dev-2');
    expect(readQueueTarget(storage, 'ws-a')).toEqual({ kind: 'device', id: 'dev-2' });
    expect(readQueueTarget(storage, 'ws-b')).toEqual(NO_QUEUE_TARGET);
    expect(readQueueTarget(storage, 'ws-c')).toBeNull();

    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readQueueTarget(blocked, 'ws-a')).toBeNull();
    expect(() => writeQueueTarget(blocked, 'ws-a', NO_QUEUE_TARGET)).not.toThrow();
    expect(readQueueTarget(null, 'ws-a')).toBeNull();
  });
});

describe('default and remembered choice', () => {
  it('offers a choice only with stations or active devices', () => {
    expect(hasQueueTargets(TARGETS)).toBe(true);
    expect(hasQueueTargets({ stations: TARGETS.stations, devices: [] })).toBe(true);
    expect(hasQueueTargets({ stations: [], devices: TARGETS.devices })).toBe(true);
    expect(hasQueueTargets(NONE_IN_BAR)).toBe(false);
    expect(hasQueueTargets(null)).toBe(false);
  });

  it('defaults to the own station while the bar has it, else to no target', () => {
    expect(defaultQueueTarget('st-tresen', TARGETS)).toEqual({ kind: 'station', id: 'st-tresen' });
    expect(defaultQueueTarget('st-deleted', TARGETS)).toEqual(NO_QUEUE_TARGET);
    expect(defaultQueueTarget(null, TARGETS)).toEqual(NO_QUEUE_TARGET);
    expect(defaultQueueTarget(undefined, TARGETS)).toEqual(NO_QUEUE_TARGET);
  });

  it('uses the remembered choice while it exists and falls back to the default when it is gone', () => {
    expect(resolveQueueTarget({ kind: 'device', id: 'dev-2' }, 'st-service', TARGETS)).toEqual({ kind: 'device', id: 'dev-2' });
    expect(resolveQueueTarget({ kind: 'station', id: 'st-tresen' }, 'st-service', TARGETS)).toEqual({ kind: 'station', id: 'st-tresen' });
    // "Alle" is a choice of its own, also against an own station.
    expect(resolveQueueTarget(NO_QUEUE_TARGET, 'st-service', TARGETS)).toEqual(NO_QUEUE_TARGET);
    // A revoked or expired device and a deleted station are no longer listed.
    expect(resolveQueueTarget({ kind: 'device', id: 'dev-revoked' }, 'st-service', TARGETS)).toEqual({ kind: 'station', id: 'st-service' });
    expect(resolveQueueTarget({ kind: 'station', id: 'st-deleted' }, null, TARGETS)).toEqual(NO_QUEUE_TARGET);
    expect(resolveQueueTarget(null, 'st-service', TARGETS)).toEqual({ kind: 'station', id: 'st-service' });
  });
});

describe('request fields', () => {
  it('sends one target; "Alle" sends stationId null so a device does not fall back to its station', () => {
    expect(queueTargetFields({ kind: 'station', id: 'st-tresen' })).toEqual({ stationId: 'st-tresen' });
    expect(queueTargetFields({ kind: 'device', id: 'dev-2' })).toEqual({ targetDeviceId: 'dev-2' });
    expect(queueTargetFields(NO_QUEUE_TARGET)).toEqual({ stationId: null });
  });

  it('sends the resolved choice with targets, and nothing in a bar without stations and active devices', () => {
    expect(queueAddTargetFields({ targets: TARGETS, remembered: null, ownStationId: 'st-service', isDevice: true })).toEqual({ stationId: 'st-service' });
    expect(queueAddTargetFields({ targets: TARGETS, remembered: { kind: 'device', id: 'dev-1' }, ownStationId: null, isDevice: false })).toEqual({
      targetDeviceId: 'dev-1',
    });
    expect(queueAddTargetFields({ targets: TARGETS, remembered: { kind: 'device', id: 'gone' }, ownStationId: null, isDevice: false })).toEqual({
      stationId: null,
    });
    expect(queueAddTargetFields({ targets: NONE_IN_BAR, remembered: { kind: 'device', id: 'dev-1' }, ownStationId: null, isDevice: true })).toEqual({});
  });

  it('while the targets are unknown: the remembered choice as it is, else what was sent before targets existed', () => {
    expect(queueAddTargetFields({ targets: null, remembered: { kind: 'device', id: 'dev-2' }, ownStationId: 'st-service', isDevice: true })).toEqual({
      targetDeviceId: 'dev-2',
    });
    expect(queueAddTargetFields({ targets: null, remembered: null, ownStationId: 'st-service', isDevice: false })).toEqual({ stationId: 'st-service' });
    expect(queueAddTargetFields({ targets: null, remembered: null, ownStationId: null, isDevice: false })).toEqual({});
    // The server records the first station of a device without a target in the body.
    expect(queueAddTargetFields({ targets: null, remembered: null, ownStationId: 'st-service', isDevice: true })).toEqual({});
  });
});

describe('"Wie Karte" in the order view', () => {
  const chosen = { targetDeviceId: 'dev-2' };
  const fallback = { stationId: 'st-service' };

  it('sends a cocktail to the station of its card group, others to the default', () => {
    expect(orderItemTargetFields({ followsCard: true, cardStationId: 'st-tresen', chosen, fallback })).toEqual({ stationId: 'st-tresen' });
    expect(orderItemTargetFields({ followsCard: true, cardStationId: null, chosen, fallback })).toEqual(fallback);
    expect(orderItemTargetFields({ followsCard: true, cardStationId: undefined, chosen, fallback })).toEqual(fallback);
  });

  it('a chosen target overrides the card for every cocktail', () => {
    expect(orderItemTargetFields({ followsCard: false, cardStationId: 'st-tresen', chosen, fallback })).toEqual(chosen);
  });

  it('follows the card unless a target was chosen; blocked storage follows the card', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    expect(readFollowsCard(storage, 'ws-a')).toBe(true);
    writeFollowsCard(storage, 'ws-a', false);
    expect(readFollowsCard(storage, 'ws-a')).toBe(false);
    expect(readFollowsCard(storage, 'ws-b')).toBe(true);
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readFollowsCard(blocked, 'ws-a')).toBe(true);
  });
});

describe('marker of an order item', () => {
  it('resolves the station or device the fields point at, nothing for "Alle"', () => {
    expect(resolveTargetFields({ stationId: 'st-tresen' }, TARGETS)).toEqual({ kind: 'station', station: TARGETS.stations.find((s) => s.id === 'st-tresen') });
    expect(resolveTargetFields({ targetDeviceId: 'dev-1' }, TARGETS)?.kind).toBe('device');
    expect(resolveTargetFields({ stationId: null }, TARGETS)).toBeNull();
    expect(resolveTargetFields({}, TARGETS)).toBeNull();
    expect(resolveTargetFields({ stationId: 'gone' }, TARGETS)).toBeNull();
    expect(resolveTargetFields({ stationId: 'st-tresen' }, null)).toBeNull();
  });
});
