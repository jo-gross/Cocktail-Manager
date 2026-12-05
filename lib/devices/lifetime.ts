/**
 * Lifetime of a paired device (pure). The access expires after `DEVICE_IDLE_DAYS` without use; using it extends the
 * expiry at most once a day, and never past `DEVICE_MAX_LIFETIME_DAYS` after pairing: then the device pairs again.
 * `lastSeenAt` is written at most every 5 minutes, so a busy tablet costs no write per request.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const DEVICE_MAX_LIFETIME_DAYS = 365;
export const DEVICE_IDLE_DAYS = 90;
export const DEVICE_LAST_SEEN_INTERVAL_MS = 5 * 60 * 1000;
export const DEVICE_RENEWAL_INTERVAL_MS = DAY_MS;

/** Latest possible expiry: 365 days after pairing. */
export function deviceExpiryCap(pairedAt: Date): Date {
  return new Date(pairedAt.getTime() + DEVICE_MAX_LIFETIME_DAYS * DAY_MS);
}

/** Expiry after a use at `now`: idle window from now, capped at 365 days after pairing. */
export function slidingDeviceExpiry(pairedAt: Date, now: Date): Date {
  return new Date(Math.min(now.getTime() + DEVICE_IDLE_DAYS * DAY_MS, deviceExpiryCap(pairedAt).getTime()));
}

export interface DeviceLifetimeState {
  pairedAt: Date;
  expiresAt: Date;
  lastSeenAt: Date | null;
}

export interface DeviceTouch {
  lastSeenAt?: Date;
  expiresAt?: Date;
}

/**
 * What a request at `now` writes: `lastSeenAt` when the last one is older than 5 minutes, a later `expiresAt` when the
 * previous extension is more than a day old (the expiry then lies less than `idle − 1 day` ahead). `null` = nothing.
 */
export function deviceTouch(device: DeviceLifetimeState, now: Date): DeviceTouch | null {
  const touch: DeviceTouch = {};
  if (!device.lastSeenAt || now.getTime() - device.lastSeenAt.getTime() >= DEVICE_LAST_SEEN_INTERVAL_MS) touch.lastSeenAt = now;
  const renewed = slidingDeviceExpiry(device.pairedAt, now);
  if (renewed.getTime() - device.expiresAt.getTime() >= DEVICE_RENEWAL_INTERVAL_MS) touch.expiresAt = renewed;
  return touch.lastSeenAt || touch.expiresAt ? touch : null;
}

/** Whether use can still move the expiry: not within a renewal step of the 365-day cap. */
export function isExtendableByUse(device: Pick<DeviceLifetimeState, 'pairedAt' | 'expiresAt'>): boolean {
  return deviceExpiryCap(device.pairedAt).getTime() - device.expiresAt.getTime() >= DEVICE_RENEWAL_INTERVAL_MS;
}

/** Whole seconds until `expiresAt` (cookie `Max-Age`), at least 0. */
export function secondsUntil(expiresAt: Date, now: Date): number {
  return Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
}
