import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookie } from 'better-auth/cookies';

/** Cookie of a paired bar device (lib/devices/cookie.ts; not imported here, the proxy stays dependency-free). */
const DEVICE_COOKIE = 'cm-device';

/**
 * Next.js 16 Proxy for protecting routes
 *
 * This proxy protects all routes under /workspaces/* by checking for
 * a BetterAuth session cookie or the cookie of a paired bar device. The
 * actual validation happens in API routes via auth.api.getSession() and
 * the device lookup; the app shell decides which pages a device may open.
 *
 * Note: Cookie-based checks are the recommended approach by BetterAuth
 * for optimistic redirects. Full validation should happen in pages/routes.
 */
export function proxy(request: NextRequest) {
  const sessionCookie = getSessionCookie(request);

  if (!sessionCookie && !request.cookies.get(DEVICE_COOKIE)?.value) {
    // No session cookie, redirect to home page (which has login)
    return NextResponse.redirect(new URL('/', request.url));
  }

  // Session or device cookie exists, allow the request
  return NextResponse.next();
}

export const config = {
  matcher: ['/workspaces/:path*'],
};
