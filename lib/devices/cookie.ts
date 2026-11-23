/**
 * The `cm-device` cookie (server only): the device token, httpOnly, `SameSite=Lax`, path `/`, `Secure` on https and
 * `Max-Age` up to the device's `expiresAt`. JavaScript never sees it; the client learns about its device from
 * `GET /api/device`.
 */
import type { IncomingMessage } from 'http';
import { readCookie } from '@lib/http/cookies';

export const DEVICE_COOKIE = 'cm-device';

/** The raw device token of the request, if any. */
export function readDeviceToken(req: Pick<IncomingMessage, 'headers'>): string | undefined {
  const value = readCookie(req.headers.cookie, DEVICE_COOKIE);
  return value ? value : undefined;
}

/** Whether the request carries a device cookie at all (no database access). */
export function hasDeviceCookie(req: Pick<IncomingMessage, 'headers'>): boolean {
  return readDeviceToken(req) !== undefined;
}

export function serializeDeviceCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return [`${DEVICE_COOKIE}=${token}`, 'Path=/', `Max-Age=${maxAgeSeconds}`, 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])].join('; ');
}

export function clearDeviceCookie(secure: boolean): string {
  return serializeDeviceCookie('', 0, secure);
}
