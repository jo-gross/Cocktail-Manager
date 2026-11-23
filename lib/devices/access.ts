/**
 * Device tiers and the effective access of a bar device (pure, browser-safe). See docs/DEVICES.md.
 *
 * Every API operation states the lowest tier a device needs (`RouteSpec.device`); an operation without a tier refuses
 * devices. Tiers are ordered: a device that reaches `bar` also passes `order` and `read` operations.
 *
 * Stage D4 (operators with PIN) extends `effectiveDeviceTier` with the operator: an operator can raise the tier of a
 * device (`manage` for MANAGER members, capped by the device's `maxRole`) and lift `requireOperator`.
 */

export const DEVICE_TIERS = ['read', 'order', 'bar', 'manage'] as const;
export type DeviceTier = (typeof DEVICE_TIERS)[number];

export const DEVICE_BASE_ACCESS = ['VIEW', 'ORDER', 'BAR'] as const;
export type DeviceBaseAccess = (typeof DEVICE_BASE_ACCESS)[number];

/** Tier an anonymous device reaches with its base access. `manage` is never reached without an operator. */
const BASE_ACCESS_TIER: Record<DeviceBaseAccess, DeviceTier> = { VIEW: 'read', ORDER: 'order', BAR: 'bar' };

export function deviceTierRank(tier: DeviceTier): number {
  return DEVICE_TIERS.indexOf(tier);
}

/** Whether a device with tier `granted` may call an operation that needs `required`. */
export function deviceTierAllows(granted: DeviceTier, required: DeviceTier): boolean {
  return deviceTierRank(granted) >= deviceTierRank(required);
}

export interface DeviceAccessConfig {
  baseAccess: DeviceBaseAccess;
  requireOperator: boolean;
}

/**
 * Effective tier of a device without an operator: its base access, or only `read` while `requireOperator` is set
 * (operators come with stage D4).
 */
export function effectiveDeviceTier(device: DeviceAccessConfig): DeviceTier {
  if (device.requireOperator) return 'read';
  return BASE_ACCESS_TIER[device.baseAccess];
}
