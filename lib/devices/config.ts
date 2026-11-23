/**
 * Limits and defaults of bar devices and pairing codes (pure, browser-safe; shared by the API schema and the UI).
 */
import type { DeviceBaseAccess } from './access';
import type { StationGroupMode } from '@lib/stations/groupDisplay';
import type { QueueFilter } from '@lib/queue/view';
import type { AppLocale } from '@lib/i18n/locales';

export const MAX_DEVICE_NAME_LENGTH = 60;
/** Room for the running number (` 50`) in the names of devices from a multi-use code. */
export const MAX_MULTI_USE_NAME_LENGTH = MAX_DEVICE_NAME_LENGTH - 3;
export const MAX_PAIRING_CODE_USES = 50;
export const SINGLE_USE_CODE_MINUTES = 15;
export const DEFAULT_MULTI_USE_CODE_MINUTES = 60;
export const MAX_MULTI_USE_CODE_MINUTES = 24 * 60;
export const MIN_AUTO_LOCK_SECONDS = 60;
export const MAX_AUTO_LOCK_SECONDS = 60 * 60;
/** Technical cap of open pairing codes per workspace. */
export const MAX_OPEN_PAIRING_CODES = 50;

export const DEVICE_THEMES = ['light', 'dark', 'auto'] as const;
export type DeviceTheme = (typeof DEVICE_THEMES)[number];

/** Operators never exceed MANAGER on a device (stage D4). */
export const DEVICE_MAX_ROLES = ['USER', 'MANAGER'] as const;
export type DeviceMaxRole = (typeof DEVICE_MAX_ROLES)[number];

export const DEVICE_STATUSES = ['active', 'revoked', 'expired'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export interface DeviceConfig {
  stationIds: string[];
  baseAccess: DeviceBaseAccess;
  requireOperator: boolean;
  maxRole: DeviceMaxRole;
  groupMode: StationGroupMode;
  allowShowAll: boolean;
  queueFilter: QueueFilter;
  autoLockSeconds: number | null;
  language: AppLocale | null;
  theme: DeviceTheme | null;
  keepAwake: boolean;
}

/** New devices: base access `BAR`, every group shown, all of the queue, the browser's language and theme. */
export const DEFAULT_DEVICE_CONFIG: DeviceConfig = {
  stationIds: [],
  baseAccess: 'BAR',
  requireOperator: false,
  maxRole: 'MANAGER',
  groupMode: 'ALL',
  allowShowAll: true,
  queueFilter: 'ALL',
  autoLockSeconds: null,
  language: null,
  theme: null,
  keepAwake: true,
};
