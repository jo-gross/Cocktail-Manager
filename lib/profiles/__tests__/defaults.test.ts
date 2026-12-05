import { describe, expect, it } from 'vitest';
import { DEFAULT_DEVICE_DEFAULTS, isDeviceDefaultSetting, parseDeviceDefaults, validateDeviceDefaultSetting } from '@lib/profiles/defaults';
import { validateWorkspaceSettingValue } from '@lib/workspace/workspaceLocaleSettings';

describe('device defaults of a bar', () => {
  it('default to attribution off, PINs of 4 digits and 5 minutes of inactivity', () => {
    expect(DEFAULT_DEVICE_DEFAULTS).toEqual({ attributeProfiles: false, minPinLength: 4, autoLockSeconds: 300 });
    expect(parseDeviceDefaults({})).toEqual(DEFAULT_DEVICE_DEFAULTS);
  });

  it('read stored values and ignore broken ones', () => {
    expect(parseDeviceDefaults({ attributeProfiles: 'true', minPinLength: '6', deviceAutoLockSeconds: '900' })).toEqual({
      attributeProfiles: true,
      minPinLength: 6,
      autoLockSeconds: 900,
    });
    expect(parseDeviceDefaults({ attributeProfiles: 'yes', minPinLength: '12', deviceAutoLockSeconds: '5' })).toEqual(DEFAULT_DEVICE_DEFAULTS);
  });

  it('validate like the other workspace settings', () => {
    expect(isDeviceDefaultSetting('minPinLength')).toBe(true);
    expect(isDeviceDefaultSetting('timezone')).toBe(false);
    expect(validateDeviceDefaultSetting('attributeProfiles', 'false')).toBeNull();
    expect(validateDeviceDefaultSetting('attributeProfiles', 'TRUE')).not.toBeNull();
    expect(validateDeviceDefaultSetting('minPinLength', '8')).toBeNull();
    expect(validateDeviceDefaultSetting('minPinLength', '4.5')).not.toBeNull();
    expect(validateDeviceDefaultSetting('deviceAutoLockSeconds', '60')).toBeNull();
    expect(validateDeviceDefaultSetting('deviceAutoLockSeconds', '3601')).not.toBeNull();
    expect(validateWorkspaceSettingValue('minPinLength', '3')).not.toBeNull();
    // Empty values clear a setting, so its default applies.
    expect(validateWorkspaceSettingValue('minPinLength', null)).toBeNull();
  });
});
