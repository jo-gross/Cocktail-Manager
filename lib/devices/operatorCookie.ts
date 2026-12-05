/**
 * The `cm-operator` cookie (server only): the token of an operator session, httpOnly, `SameSite=Lax`, path `/`,
 * `Secure` on https, `Max-Age` up to the 12-hour end of the session. The database keeps only its SHA-256, and the
 * session counts only together with the `cm-device` cookie of its device.
 */
import type { IncomingMessage } from 'http';
import { readCookie } from '@lib/http/cookies';

export const OPERATOR_COOKIE = 'cm-operator';

/**
 * Response header about the operator of a device request:
 * - `ended`: the request carried the cookie of an operator session that is over (it ran as the device alone); the
 *   client then reloads its device and shows the profile picker;
 * - `active`: the answer was made for a signed-in operator. The service worker never stores such answers offline
 *   (lib/offline/operatorCache.ts): operator data never stays on the tablet.
 */
export const OPERATOR_ENDED_HEADER = 'X-CM-Operator';

export function readOperatorToken(req: Pick<IncomingMessage, 'headers'>): string | undefined {
  const value = readCookie(req.headers.cookie, OPERATOR_COOKIE);
  return value ? value : undefined;
}

export function serializeOperatorCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return [`${OPERATOR_COOKIE}=${token}`, 'Path=/', `Max-Age=${maxAgeSeconds}`, 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])].join('; ');
}

export function clearOperatorCookie(secure: boolean): string {
  return serializeOperatorCookie('', 0, secure);
}
