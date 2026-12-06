/**
 * Device mode of the browser (pure, browser-safe): who uses the app, which routes a device may open, and how the
 * configuration of `GET /api/device` drives the bar view. See docs/DEVICES.md.
 */
import type { DeviceAccessLevel, OperatorRole } from './access';
import { deviceTierAllows } from './access';
import type { DeviceOperatorDto, DeviceSessionDto } from '@lib/schemas/devices';
import type { WorkspaceDto } from '@lib/schemas/workspace';
import type { StationDisplayInput } from '@lib/stations/groupDisplay';
import type { QueueFilter, QueueSelf } from '@lib/queue/view';

/** The operator of a device as the client knows it: the profile's name and colour and the role it acts with. */
export type ClientOperator = Pick<DeviceOperatorDto, 'profileId' | 'name' | 'color' | 'role'>;

/**
 * Who uses the app in this browser. A personal session always wins over a paired device; the operator of a device
 * (a profile signed in with its PIN) sets its `access`.
 */
export type ClientPrincipal =
  | { kind: 'user'; userId: string }
  | { kind: 'device'; deviceId: string; workspaceId: string; name: string; access: DeviceAccessLevel; operator?: ClientOperator };

export function devicePrincipalOf(session: DeviceSessionDto): ClientPrincipal {
  const { operator } = session;
  return {
    kind: 'device',
    deviceId: session.device.id,
    workspaceId: session.workspace.id,
    name: session.device.name,
    access: session.device.access,
    ...(operator ? { operator: { profileId: operator.profileId, name: operator.name, color: operator.color, role: operator.role } } : {}),
  };
}

const ROLE_RANK = { USER: 0, MANAGER: 1, ADMIN: 2, OWNER: 3 } as const;
type AnyRole = keyof typeof ROLE_RANK;

/** Whether `granted` (a member's role, or an operator's) includes `required` (USER ⊂ MANAGER ⊂ ADMIN ⊂ OWNER). */
export function roleAllows(granted: AnyRole | null | undefined, required: AnyRole): boolean {
  return granted != null && ROLE_RANK[granted] >= ROLE_RANK[required];
}

/** The role the pages of a device check: its operator's (USER or MANAGER); a device alone has none. */
export function deviceRole(session: DeviceSessionDto): OperatorRole | null {
  return session.operator?.role ?? null;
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
    publicSlug: session.workspace.publicSlug,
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

/**
 * "Own" queue entries of a device: those of its operator while the bar attributes profiles (entries then name the
 * profile), else those queued or made by the device; in both cases also those queued for the device ("Für").
 */
export function deviceQueueSelf(session: DeviceSessionDto): QueueSelf {
  if (session.operator?.attributed) return { kind: 'profile', id: session.operator.profileId, deviceId: session.device.id };
  return { kind: 'device', id: session.device.id, deviceId: session.device.id };
}

/** The default queue filter of the device; `STATION` without stations shows everything. */
export function deviceQueueFilter(session: DeviceSessionDto): QueueFilter {
  return session.device.queueFilter === 'STATION' && session.device.stationIds.length === 0 ? 'ALL' : session.device.queueFilter;
}

/** What the bar view offers a device: queueing from `order`, working the queue and booking from `bar`. */
export function deviceCapabilities(access: DeviceAccessLevel): { canQueue: boolean; canWorkQueue: boolean } {
  return { canQueue: deviceTierAllows(access, 'order'), canWorkQueue: deviceTierAllows(access, 'bar') };
}

export type DeviceRouteDecision = 'allow' | 'barView' | 'otherWorkspace' | 'signIn';

/** Pages without workspace data of a member: pairing, the public monitor and Next's error pages. */
const OPEN_DEVICE_ROUTES = new Set(['/geraet', '/signage', '/404', '/500', '/_error']);

const MANAGE = '/workspaces/[workspaceId]/manage';

/**
 * Manage pages of the content a MANAGER operator keeps on the device (the `manage` tier, docs/DEVICES.md), matched
 * exactly. Settings (also the translation center, which `/manage/translations` leads to), the devices and profiles next
 * to the stations, members, statistics, logs and help stay closed.
 */
export const OPERATOR_MANAGE_ROUTES: ReadonlySet<string> = new Set([
  MANAGE,
  ...['cocktails', 'ingredients', 'garnishes', 'glasses', 'cards', 'calculations', 'guest-menus'].flatMap((page) => [
    `${MANAGE}/${page}`,
    `${MANAGE}/${page}/[id]`,
  ]),
  `${MANAGE}/guest-info`,
  `${MANAGE}/tags`,
  `${MANAGE}/stations`,
  `${MANAGE}/monitor`,
]);

/**
 * Routes of a device: the bar view (cards, order view, search, cocktail details) of its own bar and the pairing page,
 * with a MANAGER operator also the content pages of `OPERATOR_MANAGE_ROUTES`. The start page leads to the bar view
 * unless the person wants to sign in (`?login`). Everything else asks for a personal sign-in.
 */
export function deviceRouteDecision(
  pathname: string,
  query: Record<string, string | string[] | undefined>,
  workspaceId: string,
  operatorRole: OperatorRole | null = null,
): DeviceRouteDecision {
  if (OPEN_DEVICE_ROUTES.has(pathname)) return 'allow';
  if (pathname === '/') return query.login !== undefined ? 'allow' : 'barView';
  const ofBar = pathname === '/workspaces/[workspaceId]' || (operatorRole === 'MANAGER' && OPERATOR_MANAGE_ROUTES.has(pathname));
  if (ofBar) {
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
export function defaultDeviceSettings(access: DeviceAccessLevel): ViewSetting[] {
  return [{ setting: 'showStatisticActions', value: deviceCapabilities(access).canQueue ? 'true' : 'false' }];
}

/** The view settings of the device in this browser over its defaults; unreadable storage yields the defaults. */
export function readDeviceSettings(storage: ReadStorage | null | undefined, deviceId: string, access: DeviceAccessLevel): ViewSetting[] {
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
