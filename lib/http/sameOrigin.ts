/**
 * Same-origin check for state-changing browser requests (CSRF defence in depth, server only).
 *
 * Browsers send `Sec-Fetch-Site` and `Origin` with every `fetch` POST; a foreign page can set neither. A request is
 * refused when `Sec-Fetch-Site` is present and not `same-origin`, or when `Origin` names another host than the request
 * (`Host`/`X-Forwarded-Host`) or the configured public URL. Requests without both headers come from non-browser
 * clients, which a third-party page cannot make on a visitor's behalf.
 */
import type { IncomingMessage } from 'http';

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value)?.split(',')[0].trim() || undefined;
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

export function isSameOriginRequest(req: IncomingMessage): boolean {
  const site = header(req, 'sec-fetch-site');
  if (site && site !== 'same-origin') return false;

  const origin = req.headers.origin;
  if (origin === undefined) return true;
  const originHost = hostOf(Array.isArray(origin) ? origin[0] : origin);
  if (!originHost) return false;
  const allowed = [
    header(req, 'x-forwarded-host'),
    header(req, 'host'),
    hostOf(process.env.BETTER_AUTH_URL),
    hostOf(process.env.NEXTAUTH_URL),
    hostOf(process.env.NEXT_PUBLIC_APP_URL),
  ];
  return allowed.some((host) => host !== undefined && host.toLowerCase() === originHost.toLowerCase());
}
