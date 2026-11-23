import { describe, expect, it } from 'vitest';
import { DEVICE_BASE_ACCESS, DEVICE_TIERS, deviceTierAllows, deviceTierRank, effectiveDeviceTier, type DeviceTier } from '@lib/devices/access';

describe('device tiers', () => {
  it('are ordered read < order < bar < manage', () => {
    expect(DEVICE_TIERS.map(deviceTierRank)).toEqual([0, 1, 2, 3]);
  });

  it('a tier passes the operations of its own and every lower tier, never a higher one', () => {
    const allowed = (granted: DeviceTier) => DEVICE_TIERS.filter((required) => deviceTierAllows(granted, required));
    expect(allowed('read')).toEqual(['read']);
    expect(allowed('order')).toEqual(['read', 'order']);
    expect(allowed('bar')).toEqual(['read', 'order', 'bar']);
    expect(allowed('manage')).toEqual(['read', 'order', 'bar', 'manage']);
  });
});

describe('effectiveDeviceTier', () => {
  it('follows the base access', () => {
    expect(effectiveDeviceTier({ baseAccess: 'VIEW', requireOperator: false })).toBe('read');
    expect(effectiveDeviceTier({ baseAccess: 'ORDER', requireOperator: false })).toBe('order');
    expect(effectiveDeviceTier({ baseAccess: 'BAR', requireOperator: false })).toBe('bar');
  });

  it('`requireOperator` forces read, whatever the base access', () => {
    for (const baseAccess of DEVICE_BASE_ACCESS) expect(effectiveDeviceTier({ baseAccess, requireOperator: true })).toBe('read');
  });

  it('never reaches manage without an operator', () => {
    for (const baseAccess of DEVICE_BASE_ACCESS) {
      for (const requireOperator of [false, true]) expect(effectiveDeviceTier({ baseAccess, requireOperator })).not.toBe('manage');
    }
  });
});
