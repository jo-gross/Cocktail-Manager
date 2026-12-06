import { describe, expect, it } from 'vitest';
import {
  DEVICE_IDLE_DAYS,
  DEVICE_MAX_LIFETIME_DAYS,
  deviceExpiryCap,
  deviceTouch,
  isExtendableByUse,
  secondsUntil,
  slidingDeviceExpiry,
  type DeviceLifetimeState,
} from '@lib/devices/lifetime';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const pairedAt = new Date('2026-01-01T12:00:00.000Z');
const at = (ms: number) => new Date(pairedAt.getTime() + ms);

describe('slidingDeviceExpiry', () => {
  it('extends the access by the idle window from the last use', () => {
    expect(slidingDeviceExpiry(pairedAt, pairedAt)).toEqual(at(DEVICE_IDLE_DAYS * DAY));
    expect(slidingDeviceExpiry(pairedAt, at(100 * DAY))).toEqual(at((100 + DEVICE_IDLE_DAYS) * DAY));
  });

  it('never goes past 365 days after pairing', () => {
    expect(deviceExpiryCap(pairedAt)).toEqual(at(DEVICE_MAX_LIFETIME_DAYS * DAY));
    expect(slidingDeviceExpiry(pairedAt, at(300 * DAY))).toEqual(at(DEVICE_MAX_LIFETIME_DAYS * DAY));
    expect(slidingDeviceExpiry(pairedAt, at(400 * DAY))).toEqual(at(DEVICE_MAX_LIFETIME_DAYS * DAY));
  });
});

describe('deviceTouch', () => {
  const fresh: DeviceLifetimeState = { pairedAt, expiresAt: at(DEVICE_IDLE_DAYS * DAY), lastSeenAt: pairedAt };

  it('writes nothing within 5 minutes and before a day has passed', () => {
    expect(deviceTouch(fresh, at(4 * MINUTE))).toBeNull();
  });

  it('writes lastSeenAt at most every 5 minutes', () => {
    expect(deviceTouch(fresh, at(5 * MINUTE))).toEqual({ lastSeenAt: at(5 * MINUTE) });
    expect(deviceTouch({ ...fresh, lastSeenAt: null }, at(MINUTE))).toEqual({ lastSeenAt: at(MINUTE) });
  });

  it('extends the expiry at most once a day', () => {
    expect(deviceTouch({ ...fresh, lastSeenAt: at(23 * 60 * MINUTE) }, at(23 * 60 * MINUTE + MINUTE))).toBeNull();
    expect(deviceTouch(fresh, at(DAY))).toEqual({ lastSeenAt: at(DAY), expiresAt: at((1 + DEVICE_IDLE_DAYS) * DAY) });
  });

  it('stops extending at the cap', () => {
    const late: DeviceLifetimeState = { pairedAt, expiresAt: deviceExpiryCap(pairedAt), lastSeenAt: at(300 * DAY) };
    expect(deviceTouch(late, at(320 * DAY))).toEqual({ lastSeenAt: at(320 * DAY) });
  });
});

describe('isExtendableByUse', () => {
  it('is true until the expiry is within a day of the cap', () => {
    expect(isExtendableByUse({ pairedAt, expiresAt: at(DEVICE_IDLE_DAYS * DAY) })).toBe(true);
    expect(isExtendableByUse({ pairedAt, expiresAt: at((DEVICE_MAX_LIFETIME_DAYS - 1) * DAY) })).toBe(true);
    expect(isExtendableByUse({ pairedAt, expiresAt: at((DEVICE_MAX_LIFETIME_DAYS - 1) * DAY + 1) })).toBe(false);
    expect(isExtendableByUse({ pairedAt, expiresAt: deviceExpiryCap(pairedAt) })).toBe(false);
  });
});

describe('secondsUntil', () => {
  it('gives the cookie Max-Age in whole seconds, never negative', () => {
    expect(secondsUntil(at(90_500), pairedAt)).toBe(90);
    expect(secondsUntil(pairedAt, at(1000))).toBe(0);
  });
});
