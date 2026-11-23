/**
 * Device mode of the browser (pure, browser-safe): who uses the app, which routes a device may open, and how the
 * configuration of `GET /api/device` drives the bar view. See docs/DEVICES.md.
 */
import type { DeviceTier } from './access';
import { deviceTierAllows } from './access';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import type { WorkspaceDto } from '@lib/schemas/workspace';
import type { StationDisplayInput } from '@lib/stations/groupDisplay';
import type { QueueFilter, QueueSelf } from '@lib/queue/view';

/**
 * Who uses the app in this browser. A personal session always wins over a paired device. Stage D4 adds the operator
 * of a device (`operator?: { profileId, name, color, role }`), which may raise `access`.
 */
export type ClientPrincipal = { kind: 'user'; userId: string } | { kind: 'device'; deviceId: string; workspaceId: string; name: string; access: DeviceTier };

export function devicePrincipalOf(session: DeviceSessionDto): ClientPrincipal {
  return { kind: 'device', deviceId: session.device.id, workspaceId: session.workspace.id, name: session.device.name, access: session.device.access };
}

/**
 * The workspace as the app shell expects it, built from the device's view of its bar: no members (a device never
 * sees them) and only the settings a device reads.
 */
export function deviceWorkspaceDto(session: DeviceSessionDto): WorkspaceDto {
  return {
    id: session.workspace.id,
    name: session.workspace.name,
    description: null,
    image: null,
    isDemo: false,
    expiresAt: null,
    isExternallyManaged: false,
    publicSlug: null,
    setupCompletedAt: session.workspace.setupCompletedAt,
    isTemplate: false,
    settings: session.workspace.settings as WorkspaceDto['settings'],
    members: [],
  };
}

/** Group display of the bar view from the device configuration (`allowShowAll` from the device). */
export function deviceStationDisplay(session: DeviceSessionDto): StationDisplayInput {
  return { stationIds: session.device.stationIds, mode: session.device.groupMode, allowShowAll: session.device.allowShowAll };
}

/** "Own" queue entries of a device: queued or made by the device. */
export function deviceQueueSelf(session: DeviceSessionDto): QueueSelf {
  return { kind: 'device', id: session.device.id };
}

/** The default queue filter of the device; `STATION` without stations shows everything. */
export function deviceQueueFilter(session: DeviceSessionDto): QueueFilter {
  return session.device.queueFilter === 'STATION' && session.device.stationIds.length === 0 ? 'ALL' : session.device.queueFilter;
}

/** What the bar view offers a device: queueing from `order`, working the queue and booking from `bar`. */
export function deviceCapabilities(access: DeviceTier): { canQueue: boolean; canWorkQueue: boolean } {
  return { canQueue: deviceTierAllows(access, 'order'), canWorkQueue: deviceTierAllows(access, 'bar') };
}

export type DeviceRouteDecision = 'allow' | 'barView' | 'otherWorkspace' | 'signIn';

/** Pages without workspace data of a member: pairing, the public monitor and Next's error pages. */
const OPEN_DEVICE_ROUTES = new Set(['/geraet', '/signage', '/404', '/500', '/_error']);

/**
 * Routes of a device: the bar view (cards, order view, search, cocktail details) of its own bar and the pairing page.
 * The start page leads to the bar view unless the person wants to sign in (`?login`). Everything else asks for a
 * personal sign-in.
 */
export function deviceRouteDecision(pathname: string, query: Record<string, string | string[] | undefined>, workspaceId: string): DeviceRouteDecision {
  if (OPEN_DEVICE_ROUTES.has(pathname)) return 'allow';
  if (pathname === '/') return query.login !== undefined ? 'allow' : 'barView';
  if (pathname === '/workspaces/[workspaceId]') {
    const requested = Array.isArray(query.workspaceId) ? query.workspaceId[0] : query.workspaceId;
    return !requested || requested === workspaceId ? 'allow' : 'otherWorkspace';
  }
  return 'signIn';
}

// ---------------------------------------------------------------------------
// View settings of a device (in this browser, like `UserSetting`s of a person)
// ---------------------------------------------------------------------------

export interface ViewSetting {
  setting: string;
  value: string | null;
}

type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function deviceSettingsKey(deviceId: string): string {
  return `cm.deviceSettings.${deviceId}`;
}

/** Defaults of a device: statistic actions (queue buttons, booking, queue panel) when the device may use them. */
export function defaultDeviceSettings(access: DeviceTier): ViewSetting[] {
  return [{ setting: 'showStatisticActions', value: deviceCapabilities(access).canQueue ? 'true' : 'false' }];
}

/** The view settings of the device in this browser over its defaults; unreadable storage yields the defaults. */
export function readDeviceSettings(storage: ReadStorage | null | undefined, deviceId: string, access: DeviceTier): ViewSetting[] {
  const settings = new Map(defaultDeviceSettings(access).map((entry) => [entry.setting, entry.value]));
  try {
    const stored = JSON.parse(storage?.getItem(deviceSettingsKey(deviceId)) ?? '{}') as unknown;
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [setting, value] of Object.entries(stored as Record<string, unknown>)) {
        if (typeof value === 'string' || value === null) settings.set(setting, value);
      }
    }
  } catch {
    // Unreadable: the defaults apply.
  }
  return [...settings].map(([setting, value]) => ({ setting, value }));
}

export function writeDeviceSetting(storage: WriteStorage | null | undefined, deviceId: string, setting: string, value: string | null): void {
  try {
    const current = JSON.parse(storage?.getItem(deviceSettingsKey(deviceId)) ?? '{}') as Record<string, unknown>;
    const next = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
    storage?.setItem(deviceSettingsKey(deviceId), JSON.stringify({ ...next, [setting]: value }));
  } catch {
    // Not persisted; the choice lasts until the page is reloaded.
  }
}
