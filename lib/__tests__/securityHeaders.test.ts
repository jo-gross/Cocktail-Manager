/**
 * Security headers of `next.config.mjs` as Next attaches them: every rule whose `source` matches the path (Next's own
 * path matcher), later rules overriding earlier ones for the same header. Framing is denied by default; only the
 * routes meant to be embedded elsewhere (guest menus, the monitor view) stay framable.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';

const require = createRequire(import.meta.url);
const { getPathMatch } = require('next/dist/shared/lib/router/utils/path-match.js') as {
  getPathMatch: (
    path: string,
    options: { strict: boolean; removeUnnamedParams: boolean; regexModifier?: (regex: string) => string },
  ) => (pathname: string) => unknown;
};
const { modifyRouteRegex } = require('next/dist/lib/redirect-status.js') as { modifyRouteRegex: (regex: string) => string };

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

/** The matcher Next's server builds for a header rule (next/dist/server/lib/router-utils/filesystem.js). */
const matcherOf = (source: string) => getPathMatch(source, { strict: true, removeUnnamedParams: true, regexModifier: (regex) => modifyRouteRegex(regex) });

async function headersFor(pathname: string): Promise<Record<string, string>> {
  const rules = (await (nextConfig as { headers: () => Promise<HeaderRule[]> }).headers()) ?? [];
  const result: Record<string, string> = {};
  for (const rule of rules) {
    if (matcherOf(rule.source)(pathname) === false) continue;
    for (const header of rule.headers) result[header.key] = header.value;
  }
  return result;
}

const DENIED = { 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "frame-ancestors 'self'" };

describe('next.config.mjs headers', () => {
  it.each([
    '/',
    '/geraet',
    '/workspaces/ws1',
    '/workspaces/ws1/manage/devices',
    '/api/device',
    '/api/device/pair',
    '/api/v1/workspaces/ws1/cocktails',
    '/api/signage/ws1',
    '/api/public/menus/bar/abend',
    '/404',
    '/sw.js',
    // Only exactly `/m/…` and `/signage` are exempt.
    '/m',
    '/mx',
    '/menu',
    '/signages',
    '/signage-old',
    '/workspaces/ws1/m/x',
  ])('denies foreign framing on %s', async (pathname) => {
    expect(await headersFor(pathname)).toMatchObject(DENIED);
  });

  it.each(['/m/bar', '/m/bar/abend', '/signage', '/signage/'])('leaves %s framable (its own policy)', async (pathname) => {
    const headers = await headersFor(pathname);
    expect(headers).not.toHaveProperty('X-Frame-Options');
    expect(headers).not.toHaveProperty('Content-Security-Policy');
  });

  it('sends the base headers everywhere', async () => {
    for (const pathname of ['/', '/m/bar', '/signage', '/workspaces/ws1', '/api/device']) {
      expect(await headersFor(pathname)).toMatchObject({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    }
  });

  it('keeps the pairing page out of Referer headers and caches', async () => {
    expect(await headersFor('/geraet')).toMatchObject({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', ...DENIED });
    expect(await headersFor('/workspaces/ws1')).not.toHaveProperty('Cache-Control');
  });
});
