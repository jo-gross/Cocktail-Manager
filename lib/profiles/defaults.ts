/**
 * "Gerätestandards der Bar" (pure, browser-safe): three workspace settings for profiles and operators, stored as
 * strings like every `WorkspaceSetting`. Missing or unreadable values mean the default, so bars that never touched them
 * behave as documented.
 *
 * - `attributeProfiles` (`true`/`false`, default off): store the operator's profile on queue entries, bookings and
 *   audit entries. Off, only the device is stored (privacy, docs/DEVICES.md "Attribution and privacy").
 * - `minPinLength` (4–8, default 4): shortest PIN of new or changed PINs.
 * - `deviceAutoLockSeconds` (60–3600, default 300): inactivity lock of operators on devices without their own value.
 */
import { MAX_AUTO_LOCK_SECONDS, MIN_AUTO_LOCK_SECONDS } from '@lib/devices/config';
import { DEFAULT_MIN_PIN_LENGTH, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from './pin';

export const DEVICE_DEFAULT_SETTINGS = ['attributeProfiles', 'minPinLength', 'deviceAutoLockSeconds'] as const;
export type DeviceDefaultSetting = (typeof DEVICE_DEFAULT_SETTINGS)[number];

export const DEFAULT_DEVICE_AUTO_LOCK_SECONDS = 300;

export interface DeviceDefaults {
  attributeProfiles: boolean;
  minPinLength: number;
  autoLockSeconds: number;
}

export const DEFAULT_DEVICE_DEFAULTS: DeviceDefaults = {
  attributeProfiles: false,
  minPinLength: DEFAULT_MIN_PIN_LENGTH,
  autoLockSeconds: DEFAULT_DEVICE_AUTO_LOCK_SECONDS,
};

export function isDeviceDefaultSetting(setting: string): setting is DeviceDefaultSetting {
  return (DEVICE_DEFAULT_SETTINGS as readonly string[]).includes(setting);
}

function integerIn(value: string, min: number, max: number): number | null {
  if (!/^\d{1,5}$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/** Error message for an invalid value of one of the three settings, else null (empty values clear the setting). */
export function validateDeviceDefaultSetting(setting: DeviceDefaultSetting, value: string): string | null {
  switch (setting) {
    case 'attributeProfiles':
      return value === 'true' || value === 'false' ? null : 'attributeProfiles must be "true" or "false"';
    case 'minPinLength':
      return integerIn(value, PIN_MIN_LENGTH, PIN_MAX_LENGTH) === null
        ? `minPinLength must be a whole number from ${PIN_MIN_LENGTH} to ${PIN_MAX_LENGTH}`
        : null;
    case 'deviceAutoLockSeconds':
      return integerIn(value, MIN_AUTO_LOCK_SECONDS, MAX_AUTO_LOCK_SECONDS) === null
        ? `deviceAutoLockSeconds must be a whole number from ${MIN_AUTO_LOCK_SECONDS} to ${MAX_AUTO_LOCK_SECONDS}`
        : null;
  }
}

/** The three defaults from raw setting values (unknown or invalid values fall back to the defaults). */
export function parseDeviceDefaults(settings: Partial<Record<string, string | null | undefined>>): DeviceDefaults {
  const minPinLength = settings.minPinLength ? integerIn(settings.minPinLength, PIN_MIN_LENGTH, PIN_MAX_LENGTH) : null;
  const autoLockSeconds = settings.deviceAutoLockSeconds ? integerIn(settings.deviceAutoLockSeconds, MIN_AUTO_LOCK_SECONDS, MAX_AUTO_LOCK_SECONDS) : null;
  return {
    attributeProfiles: settings.attributeProfiles === 'true',
    minPinLength: minPinLength ?? DEFAULT_DEVICE_DEFAULTS.minPinLength,
    autoLockSeconds: autoLockSeconds ?? DEFAULT_DEVICE_DEFAULTS.autoLockSeconds,
  };
}
