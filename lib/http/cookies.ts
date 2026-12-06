/** Cookie helpers for API routes (server only, no dependencies). */
import type { IncomingMessage, ServerResponse } from 'http';

/** Value of cookie `name` from a Cookie header (values may contain `=`, e.g. signed tokens). */
export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

/** https, directly or behind a proxy that terminates TLS (`X-Forwarded-Proto`). */
export function isSecureRequest(req: IncomingMessage): boolean {
  const header = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(header) ? header[0] : header)?.split(',')[0].trim();
  if (proto) return proto === 'https';
  return !!(req.socket as { encrypted?: boolean } | undefined)?.encrypted;
}

/** Adds a `Set-Cookie` header without dropping the ones already set on the response. */
export function appendSetCookie(res: Pick<ServerResponse, 'getHeader' | 'setHeader'>, cookie: string): void {
  const existing = res.getHeader?.('Set-Cookie');
  const values = existing === undefined ? [] : Array.isArray(existing) ? existing.map(String) : [String(existing)];
  res.setHeader('Set-Cookie', [...values, cookie]);
}
