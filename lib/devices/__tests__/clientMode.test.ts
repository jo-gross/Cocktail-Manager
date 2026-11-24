import { describe, expect, it } from 'vitest';
import {
  defaultDeviceSettings,
  deviceCapabilities,
  devicePrincipalOf,
  deviceQueueFilter,
  deviceQueueSelf,
  deviceRouteDecision,
  deviceSettingsKey,
  deviceStationDisplay,
  deviceWorkspaceDto,
  OPERATOR_MANAGE_ROUTES,
  readDeviceSettings,
  roleAllows,
  writeDeviceSetting,
} from '@lib/devices/clientMode';
import type { DeviceSessionDto } from '@lib/schemas/devices';

function session(device: Partial<DeviceSessionDto['device']> = {}): DeviceSessionDto {
  return {
    device: {
      id: 'dev1',
      name: 'Tresen links',
      access: 'bar',
      baseAccess: 'BAR',
      requireOperator: false,
      stationIds: ['st-bar', 'st-terrace'],
      groupMode: 'ONLY',
      allowShowAll: false,
      queueFilter: 'STATION',
      language: 'en',
      theme: 'dark',
      keepAwake: true,
      expiresAt: '2027-01-01T00:00:00.000Z',
      ...device,
    },
    workspace: {
      id: 'ws1',
      name: 'Bar Eins',
      setupCompletedAt: null,
      publicSlug: 'bar-eins',
      settings: { timezone: 'Europe/Berlin', statisticDayStartTime: '06:00' },
    },
    stations: [],
    plan: { status: 'ACTIVE', devicesIncluded: true },
    operator: null,
    profilesAvailable: false,
  };
}

const OPERATOR = { profileId: 'p1', name: 'Mia', color: '#2d9741', role: 'MANAGER', attributed: false, autoLockSeconds: 300, lockInSeconds: 280 } as const;

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe('device configuration in the bar view', () => {
  it('drives the group display, with allowShowAll from the device', () => {
    expect(deviceStationDisplay(session())).toEqual({ stationIds: ['st-bar', 'st-terrace'], mode: 'ONLY', allowShowAll: false });
    expect(deviceStationDisplay(session({ groupMode: 'HIGHLIGHT', allowShowAll: true, stationIds: [] }))).toEqual({
      stationIds: [],
      mode: 'HIGHLIGHT',
      allowShowAll: true,
    });
  });

  it('starts the queue with the configured filter; "Meine Station" without stations shows everything', () => {
    expect(deviceQueueFilter(session())).toBe('STATION');
    expect(deviceQueueFilter(session({ stationIds: [] }))).toBe('ALL');
    expect(deviceQueueFilter(session({ queueFilter: 'MINE_ONLY', stationIds: [] }))).toBe('MINE_ONLY');
  });

  it('"own" queue entries are those of the device, or of its operator while the bar attributes profiles; both with those queued for the device', () => {
    expect(deviceQueueSelf(session())).toEqual({ kind: 'device', id: 'dev1', deviceId: 'dev1' });
    expect(deviceQueueSelf({ ...session(), operator: OPERATOR })).toEqual({ kind: 'device', id: 'dev1', deviceId: 'dev1' });
    expect(deviceQueueSelf({ ...session(), operator: { ...OPERATOR, attributed: true } })).toEqual({ kind: 'profile', id: 'p1', deviceId: 'dev1' });
  });

  it('offers queueing from order and working the queue from bar', () => {
    expect(deviceCapabilities('read')).toEqual({ canQueue: false, canWorkQueue: false });
    expect(deviceCapabilities('order')).toEqual({ canQueue: true, canWorkQueue: false });
    expect(deviceCapabilities('bar')).toEqual({ canQueue: true, canWorkQueue: true });
  });

  it('knows the device as principal, with its operator, and its bar without members', () => {
    expect(devicePrincipalOf(session())).toStrictEqual({ kind: 'device', deviceId: 'dev1', workspaceId: 'ws1', name: 'Tresen links', access: 'bar' });
    expect(devicePrincipalOf({ ...session({ access: 'manage' }), operator: OPERATOR })).toEqual({
      kind: 'device',
      deviceId: 'dev1',
      workspaceId: 'ws1',
      name: 'Tresen links',
      access: 'manage',
      operator: { profileId: 'p1', name: 'Mia', color: '#2d9741', role: 'MANAGER' },
    });
    const workspace = deviceWorkspaceDto(session());
    expect(workspace).toMatchObject({
      id: 'ws1',
      name: 'Bar Eins',
      publicSlug: 'bar-eins',
      members: [],
      settings: { timezone: 'Europe/Berlin', statisticDayStartTime: '06:00' },
    });
  });
});

describe('deviceRouteDecision', () => {
  it('allows the bar view of its own bar and the open pages', () => {
    expect(deviceRouteDecision('/workspaces/[workspaceId]', { workspaceId: 'ws1', card: 'c1' }, 'ws1')).toBe('allow');
    for (const pathname of ['/geraet', '/signage', '/404', '/500', '/_error']) expect(deviceRouteDecision(pathname, {}, 'ws1')).toBe('allow');
  });

  it('sends the start page to the bar view unless the person wants to sign in', () => {
    expect(deviceRouteDecision('/', {}, 'ws1')).toBe('barView');
    expect(deviceRouteDecision('/', { login: '' }, 'ws1')).toBe('allow');
  });

  it('opens the content pages for a MANAGER operator, never settings, statistics, logs or another bar', () => {
    for (const pathname of [
      '/workspaces/[workspaceId]/manage',
      '/workspaces/[workspaceId]/manage/cocktails/[id]',
      '/workspaces/[workspaceId]/manage/cards',
      '/workspaces/[workspaceId]/manage/calculations/[id]',
      '/workspaces/[workspaceId]/manage/guest-menus',
      '/workspaces/[workspaceId]/manage/monitor',
      '/workspaces/[workspaceId]/manage/stations',
    ]) {
      expect(deviceRouteDecision(pathname, { workspaceId: 'ws1' }, 'ws1', 'MANAGER'), pathname).toBe('allow');
      expect(deviceRouteDecision(pathname, { workspaceId: 'ws1' }, 'ws1', 'USER'), pathname).toBe('signIn');
      expect(deviceRouteDecision(pathname, { workspaceId: 'ws2' }, 'ws1', 'MANAGER'), pathname).toBe('otherWorkspace');
    }
    for (const pathname of [
      '/workspaces/[workspaceId]/manage/settings',
      '/workspaces/[workspaceId]/manage/devices',
      '/workspaces/[workspaceId]/manage/profiles',
      '/workspaces/[workspaceId]/manage/settings/users',
      // The translation center is a settings page (the old address only leads there).
      '/workspaces/[workspaceId]/manage/translations',
      '/workspaces/[workspaceId]/manage/settings/translations',
      '/workspaces/[workspaceId]/manage/statistics',
      '/workspaces/[workspaceId]/manage/logs',
      '/workspaces/[workspaceId]/manage/help',
    ]) {
      expect(deviceRouteDecision(pathname, { workspaceId: 'ws1' }, 'ws1', 'MANAGER'), pathname).toBe('signIn');
    }
  });

  it('keeps the stations of the bar operations open to a MANAGER operator, never the devices or profiles', () => {
    const manage = '/workspaces/[workspaceId]/manage';
    expect(deviceRouteDecision(`${manage}/stations`, { workspaceId: 'ws1' }, 'ws1', 'MANAGER')).toBe('allow');
    // Managed next to the stations, but only with a personal sign-in: the list is matched exactly, not by prefix.
    for (const page of ['devices', 'profiles']) {
      for (const role of ['MANAGER', 'USER', null] as const) {
        expect(deviceRouteDecision(`${manage}/${page}`, { workspaceId: 'ws1' }, 'ws1', role), `${page} ${role}`).toBe('signIn');
      }
      expect(OPERATOR_MANAGE_ROUTES.has(`${manage}/${page}`)).toBe(false);
    }
    expect([...OPERATOR_MANAGE_ROUTES].filter((route) => /devices|profiles|settings/.test(route))).toEqual([]);
  });

  it('checks roles along the hierarchy', () => {
    expect(roleAllows('MANAGER', 'USER')).toBe(true);
    expect(roleAllows('MANAGER', 'MANAGER')).toBe(true);
    expect(roleAllows('MANAGER', 'ADMIN')).toBe(false);
    expect(roleAllows('OWNER', 'ADMIN')).toBe(true);
    expect(roleAllows(null, 'USER')).toBe(false);
  });

  it('refuses another bar and asks for a personal sign-in everywhere else', () => {
    expect(deviceRouteDecision('/workspaces/[workspaceId]', { workspaceId: 'ws2' }, 'ws1')).toBe('otherWorkspace');
    for (const pathname of [
      '/workspaces/[workspaceId]/manage',
      '/workspaces/[workspaceId]/manage/devices',
      '/workspaces/[workspaceId]/manage/statistics',
      '/workspaces/[workspaceId]/manage/cocktails/[id]',
      '/profile',
    ]) {
      expect(deviceRouteDecision(pathname, { workspaceId: 'ws1' }, 'ws1')).toBe('signIn');
    }
  });
});

describe('view settings of a device', () => {
  it('default to the statistic actions when the device may queue', () => {
    expect(defaultDeviceSettings('read')).toEqual([{ setting: 'showStatisticActions', value: 'false' }]);
    expect(defaultDeviceSettings('order')).toEqual([{ setting: 'showStatisticActions', value: 'true' }]);
  });

  it('are kept per device in this browser over the defaults', () => {
    const storage = memoryStorage();
    writeDeviceSetting(storage, 'dev1', 'queueGrouping', 'ALPHABETIC');
    writeDeviceSetting(storage, 'dev1', 'showStatisticActions', 'false');
    expect(JSON.parse(storage.values.get(deviceSettingsKey('dev1'))!)).toEqual({ queueGrouping: 'ALPHABETIC', showStatisticActions: 'false' });
    expect(readDeviceSettings(storage, 'dev1', 'bar')).toEqual([
      { setting: 'showStatisticActions', value: 'false' },
      { setting: 'queueGrouping', value: 'ALPHABETIC' },
    ]);
    expect(readDeviceSettings(storage, 'dev2', 'bar')).toEqual(defaultDeviceSettings('bar'));
  });

  it('fall back to the defaults for unreadable or missing storage', () => {
    expect(readDeviceSettings(memoryStorage({ [deviceSettingsKey('dev1')]: '{broken' }), 'dev1', 'bar')).toEqual(defaultDeviceSettings('bar'));
    expect(readDeviceSettings(memoryStorage({ [deviceSettingsKey('dev1')]: '["x"]' }), 'dev1', 'bar')).toEqual(defaultDeviceSettings('bar'));
    expect(readDeviceSettings(memoryStorage({ [deviceSettingsKey('dev1')]: '{"a":1,"b":"x"}' }), 'dev1', 'read')).toEqual([
      ...defaultDeviceSettings('read'),
      { setting: 'b', value: 'x' },
    ]);
    expect(readDeviceSettings(null, 'dev1', 'bar')).toEqual(defaultDeviceSettings('bar'));
    expect(() => writeDeviceSetting(null, 'dev1', 'x', 'y')).not.toThrow();
  });
});
