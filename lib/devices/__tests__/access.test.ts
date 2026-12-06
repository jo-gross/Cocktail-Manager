import { describe, expect, it } from 'vitest';
import {
  DEVICE_BASE_ACCESS,
  DEVICE_TIERS,
  deviceTierAllows,
  deviceTierRank,
  effectiveDeviceRole,
  effectiveDeviceTier,
  operatorRole,
  type DeviceTier,
} from '@lib/devices/access';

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
    for (const baseAccess of DEVICE_BASE_ACCESS) {
      if (baseAccess !== 'LOCKED') expect(effectiveDeviceTier({ baseAccess, requireOperator: true })).toBe('read');
    }
  });

  it('refuses every workspace tier on a locked device without an operator', () => {
    for (const requireOperator of [false, true]) {
      const access = effectiveDeviceTier({ baseAccess: 'LOCKED', requireOperator });
      expect(access).toBe('locked');
      expect(DEVICE_TIERS.some((tier) => deviceTierAllows(access, tier))).toBe(false);
    }
  });

  it('never reaches manage without an operator', () => {
    for (const baseAccess of DEVICE_BASE_ACCESS) {
      for (const requireOperator of [false, true]) expect(effectiveDeviceTier({ baseAccess, requireOperator })).not.toBe('manage');
    }
  });
});

describe('operators', () => {
  const ROLES = ['USER', 'MANAGER', 'ADMIN', 'OWNER'] as const;

  it('staff without an account act as USER, whatever the device allows', () => {
    for (const maxRole of ROLES) expect(operatorRole(null, maxRole)).toBe('USER');
  });

  it("members act with their live role, capped by the device's maxRole and never above MANAGER", () => {
    expect(operatorRole('USER', 'MANAGER')).toBe('USER');
    expect(operatorRole('MANAGER', 'MANAGER')).toBe('MANAGER');
    expect(operatorRole('ADMIN', 'MANAGER')).toBe('MANAGER');
    expect(operatorRole('OWNER', 'MANAGER')).toBe('MANAGER');
    for (const role of ROLES) expect(operatorRole(role, 'USER')).toBe('USER');
    // Even a device configured above MANAGER (not offered) caps at MANAGER.
    expect(operatorRole('OWNER', 'OWNER')).toBe('MANAGER');
  });

  it('replace the base access: USER reaches `bar`, MANAGER `manage`, also on a `requireOperator` device that only views', () => {
    for (const baseAccess of DEVICE_BASE_ACCESS) {
      for (const requireOperator of [false, true]) {
        expect(effectiveDeviceTier({ baseAccess, requireOperator }, { role: 'USER' })).toBe('bar');
        expect(effectiveDeviceTier({ baseAccess, requireOperator }, { role: 'MANAGER' })).toBe('manage');
      }
    }
  });

  it('the session-role check sees the operator role, a device alone USER', () => {
    expect(effectiveDeviceRole(null)).toBe('USER');
    expect(effectiveDeviceRole({ role: 'MANAGER' })).toBe('MANAGER');
  });
});
