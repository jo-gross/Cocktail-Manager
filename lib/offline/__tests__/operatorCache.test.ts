/**
 * Operator data never stays offline (docs/DEVICES.md, "Client (device mode)"): what the service worker stores of API
 * answers on a bar device, and what the client drops when an operator ends.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDeviceModeCacheUrl, operatorCacheDecision, operatorCacheWillUpdate, withoutOperator } from '../operatorCache';
import { clearOperatorCache } from '../invalidation';

const ORIGIN = 'https://bar.test';
const OPERATOR = { profileId: 'p1', name: 'Chef', color: '#000', role: 'MANAGER' };

function answer(path: string, body: unknown, init: { status?: number; operator?: string } = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (init.operator) headers.set('X-CM-Operator', init.operator);
  return { request: new Request(`${ORIGIN}${path}`), response: new Response(JSON.stringify(body), { status: init.status ?? 200, headers }) };
}

afterEach(() => vi.unstubAllGlobals());

describe('operatorCacheDecision', () => {
  it('never stores answers made for a signed-in operator', () => {
    expect(operatorCacheDecision({ pathname: '/api/v1/workspaces/w1/calculations', status: 200, operatorHeader: 'active' })).toBe('skip');
    expect(operatorCacheDecision({ pathname: '/api/device', status: 200, operatorHeader: 'active' })).toBe('skip');
  });

  it('stores the device session only without its operator', () => {
    expect(operatorCacheDecision({ pathname: '/api/device', status: 200, operatorHeader: null })).toBe('store-without-operator');
    expect(operatorCacheDecision({ pathname: '/api/device', status: 200, operatorHeader: 'ended' })).toBe('store-without-operator');
  });

  it('stores other complete answers as before, and nothing else', () => {
    expect(operatorCacheDecision({ pathname: '/api/v1/workspaces/w1/cards', status: 200, operatorHeader: null })).toBe('store');
    expect(operatorCacheDecision({ pathname: '/api/v1/workspaces/w1/cards', status: 200, operatorHeader: 'ended' })).toBe('store');
    for (const status of [0, 204, 304, 401, 403, 500]) {
      expect(operatorCacheDecision({ pathname: '/api/v1/workspaces/w1/cards', status, operatorHeader: null }), String(status)).toBe('skip');
    }
  });
});

describe('operatorCacheWillUpdate (the worker plugin)', () => {
  it('rewrites a device session with an operator before storing it', async () => {
    const { request, response } = answer('/api/device', { data: { device: { id: 'd1' }, operator: OPERATOR } });
    const stored = await operatorCacheWillUpdate({ request, response });
    expect(await stored!.json()).toEqual({ data: { device: { id: 'd1' }, operator: null } });
    expect(stored!.status).toBe(200);
  });

  it('stores nothing of an answer marked for an operator', async () => {
    expect(await operatorCacheWillUpdate(answer('/api/v1/workspaces/w1/calculations', { data: [] }, { operator: 'active' }))).toBeNull();
    expect(await operatorCacheWillUpdate(answer('/api/device', { data: { operator: OPERATOR } }, { operator: 'active' }))).toBeNull();
  });

  it('passes other answers through unchanged and drops failed ones', async () => {
    const cards = answer('/api/v1/workspaces/w1/cards', { data: [] });
    expect(await operatorCacheWillUpdate(cards)).toBe(cards.response);
    expect(await operatorCacheWillUpdate(answer('/api/v1/workspaces/w1/cards', {}, { status: 500 }))).toBeNull();
    expect(await operatorCacheWillUpdate(answer('/api/device', { data: null }))).not.toBeNull();
  });
});

describe('withoutOperator', () => {
  it('clears the operator and keeps everything else', () => {
    expect(withoutOperator({ data: { device: { id: 'd1' }, operator: OPERATOR, profilesAvailable: true } })).toEqual({
      data: { device: { id: 'd1' }, operator: null, profilesAvailable: true },
    });
    expect(withoutOperator({ data: null })).toEqual({ data: null });
    expect(withoutOperator(null)).toBeNull();
  });
});

describe('clearOperatorCache', () => {
  it("drops the bar's cached v1 reads and device routes, but keeps the device session and other bars", async () => {
    const urls = [
      '/api/device',
      '/api/device/profiles',
      '/api/v1/workspaces/w1/calculations',
      '/api/v1/workspaces/w1/cards',
      '/api/v1/workspaces/w2/cards',
      '/api/auth/get-session',
    ].map((path) => `${ORIGIN}${path}`);
    const entries = new Set(urls);
    const cache = {
      keys: async () => [...entries].map((url) => new Request(url)),
      delete: async (request: Request) => entries.delete(request.url),
    };
    vi.stubGlobal('caches', { open: vi.fn(async () => cache) });
    await clearOperatorCache('w1');
    expect([...entries].map((url) => new URL(url).pathname)).toEqual(['/api/device', '/api/v1/workspaces/w2/cards', '/api/auth/get-session']);
  });

  it('matches only the paths of device mode', () => {
    const url = (path: string) => new URL(`${ORIGIN}${path}`);
    expect(isDeviceModeCacheUrl(url('/api/v1/workspaces/w1/cards'), 'w1')).toBe(true);
    expect(isDeviceModeCacheUrl(url('/api/v1/workspaces/w10/cards'), 'w1')).toBe(false);
    expect(isDeviceModeCacheUrl(url('/api/device'), 'w1')).toBe(false);
  });
});
