/**
 * Device tiers and the effective access of a bar device (pure, browser-safe). See docs/DEVICES.md.
 *
 * Every API operation states the lowest tier a device needs (`RouteSpec.device`); an operation without a tier refuses
 * devices. Tiers are ordered: a device that reaches `bar` also passes `order` and `read` operations.
 *
 * An operator (profile with PIN) replaces the base access of the device: staff without an account reach `bar`, members
 * their live role capped by the device's `maxRole` (never above MANAGER), and MANAGER reaches `manage`.
 */

export const DEVICE_TIERS = ['read', 'order', 'bar', 'manage'] as const;
export type DeviceTier = (typeof DEVICE_TIERS)[number];
export const DEVICE_ACCESS_LEVELS = ['locked', ...DEVICE_TIERS] as const;
export type DeviceAccessLevel = (typeof DEVICE_ACCESS_LEVELS)[number];

export const DEVICE_BASE_ACCESS = ['VIEW', 'ORDER', 'BAR', 'LOCKED'] as const;
export type DeviceBaseAccess = (typeof DEVICE_BASE_ACCESS)[number];

/** Roles an operator acts with on a device: ADMIN and OWNER never take effect there. */
export const OPERATOR_ROLES = ['USER', 'MANAGER'] as const;
export type OperatorRole = (typeof OPERATOR_ROLES)[number];

type MemberRole = 'OWNER' | 'ADMIN' | 'MANAGER' | 'USER';

const ROLE_RANK: Record<MemberRole, number> = { USER: 0, MANAGER: 1, ADMIN: 2, OWNER: 3 };

/** Tier an anonymous device reaches with its base access. `manage` is never reached without an operator. */
const BASE_ACCESS_TIER: Record<DeviceBaseAccess, DeviceAccessLevel> = { VIEW: 'read', ORDER: 'order', BAR: 'bar', LOCKED: 'locked' };

export function deviceTierRank(tier: DeviceAccessLevel): number {
  return DEVICE_ACCESS_LEVELS.indexOf(tier) - 1;
}

/** Whether a device with tier `granted` may call an operation that needs `required`. */
export function deviceTierAllows(granted: DeviceAccessLevel, required: DeviceTier): boolean {
  return deviceTierRank(granted) >= deviceTierRank(required);
}

/**
 * The role of an operator: staff without an account (`memberRole` null) act as USER; a member acts with their live
 * role, capped by the device's `maxRole` and never above MANAGER.
 */
export function operatorRole(memberRole: MemberRole | null, maxRole: MemberRole): OperatorRole {
  if (memberRole === null) return 'USER';
  return Math.min(ROLE_RANK[memberRole], ROLE_RANK[maxRole], ROLE_RANK.MANAGER) >= ROLE_RANK.MANAGER ? 'MANAGER' : 'USER';
}

export interface DeviceAccessConfig {
  baseAccess: DeviceBaseAccess;
  requireOperator: boolean;
}

/**
 * Effective tier of a device: with an operator `manage` (MANAGER) or `bar` (USER, staff without an account); without
 * one its base access, or only `read` while `requireOperator` is set (except for a locked device).
 */
export function effectiveDeviceTier(device: DeviceAccessConfig, operator?: { role: OperatorRole } | null): DeviceAccessLevel {
  if (operator) return operator.role === 'MANAGER' ? 'manage' : 'bar';
  if (device.baseAccess === 'LOCKED') return 'locked';
  if (device.requireOperator) return 'read';
  return BASE_ACCESS_TIER[device.baseAccess];
}

/** The role the session-role check of an operation sees for a device: its operator's, else USER. */
export function effectiveDeviceRole(operator?: { role: OperatorRole } | null): OperatorRole {
  return operator?.role ?? 'USER';
}
