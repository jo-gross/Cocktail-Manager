import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage } from 'http';
import { clientNetworkKey, getClientIp, parseTrustProxy, TokenBucketRateLimiter } from '../rateLimit';

function request(headers: Record<string, string> = {}, ip = '10.0.0.1'): IncomingMessage {
  return { headers, socket: { remoteAddress: ip } } as unknown as IncomingMessage;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('parseTrustProxy', () => {
  it('parses the supported values', () => {
    expect(parseTrustProxy(undefined)).toEqual({ mode: 'none' });
    expect(parseTrustProxy('')).toEqual({ mode: 'none' });
    expect(parseTrustProxy('false')).toEqual({ mode: 'none' });
    expect(parseTrustProxy('true')).toEqual({ mode: 'hops', hops: 1 });
    expect(parseTrustProxy('TRUE')).toEqual({ mode: 'hops', hops: 1 });
    expect(parseTrustProxy('2')).toEqual({ mode: 'hops', hops: 2 });
    expect(parseTrustProxy('cloudflare')).toEqual({ mode: 'cloudflare' });
  });

  it('ignores invalid values', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseTrustProxy('yes please')).toEqual({ mode: 'none' });
    expect(parseTrustProxy('-1')).toEqual({ mode: 'none' });
  });
});

describe('getClientIp', () => {
  const forwarded = { 'x-forwarded-for': '6.6.6.6, 1.1.1.1, 2.2.2.2', 'x-real-ip': '3.3.3.3', 'cf-connecting-ip': '4.4.4.4' };

  it('uses only the socket address without TRUST_PROXY (spoofed headers are ignored)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(getClientIp(request(forwarded), { mode: 'none' })).toBe('10.0.0.1');
    expect(getClientIp(request({}, ''), { mode: 'none' })).toBe('unknown');
  });

  it('counts X-Forwarded-For hops from the right', () => {
    expect(getClientIp(request(forwarded), { mode: 'hops', hops: 1 })).toBe('2.2.2.2');
    expect(getClientIp(request(forwarded), { mode: 'hops', hops: 2 })).toBe('1.1.1.1');
    // More hops than entries → leftmost entry.
    expect(getClientIp(request(forwarded), { mode: 'hops', hops: 5 })).toBe('6.6.6.6');
  });

  it('falls back to X-Real-IP and the socket address in hops mode', () => {
    expect(getClientIp(request({ 'x-real-ip': '3.3.3.3' }), { mode: 'hops', hops: 1 })).toBe('3.3.3.3');
    expect(getClientIp(request(), { mode: 'hops', hops: 1 })).toBe('10.0.0.1');
  });

  it('uses CF-Connecting-IP in cloudflare mode', () => {
    expect(getClientIp(request(forwarded), { mode: 'cloudflare' })).toBe('4.4.4.4');
    expect(getClientIp(request({ 'x-forwarded-for': '6.6.6.6' }), { mode: 'cloudflare' })).toBe('10.0.0.1');
  });

  it('reads TRUST_PROXY from the environment', () => {
    vi.stubEnv('TRUST_PROXY', 'true');
    expect(getClientIp(request(forwarded))).toBe('2.2.2.2');
    vi.stubEnv('TRUST_PROXY', 'cloudflare');
    expect(getClientIp(request(forwarded))).toBe('4.4.4.4');
    vi.unstubAllEnvs();
  });
});

describe('TokenBucketRateLimiter.peek', () => {
  it('does not consume tokens', () => {
    const limiter = new TokenBucketRateLimiter({ capacity: 1, refillPerSecond: 1 });
    expect(limiter.peek('a', 0).allowed).toBe(true);
    expect(limiter.take('a', 0).allowed).toBe(true);
    expect(limiter.peek('a', 0)).toEqual({ allowed: false, retryAfterSeconds: 1 });
    expect(limiter.peek('a', 1000).allowed).toBe(true);
  });
});

describe('TokenBucketRateLimiter.refund', () => {
  it('gives back a taken token, never above the capacity', () => {
    const limiter = new TokenBucketRateLimiter({ capacity: 2, refillPerSecond: 0.001 });
    expect(limiter.take('a', 0).allowed).toBe(true);
    expect(limiter.take('a', 0).allowed).toBe(true);
    expect(limiter.take('a', 0).allowed).toBe(false);
    limiter.refund('a', 0);
    expect(limiter.take('a', 0).allowed).toBe(true);
    limiter.refund('a', 0);
    limiter.refund('a', 0);
    limiter.refund('a', 0);
    expect(limiter.take('a', 0).allowed).toBe(true);
    expect(limiter.take('a', 0).allowed).toBe(true);
    expect(limiter.take('a', 0).allowed).toBe(false);
  });

  it('ignores keys it never saw', () => {
    const limiter = new TokenBucketRateLimiter({ capacity: 1, refillPerSecond: 1 });
    limiter.refund('unknown', 0);
    expect(limiter.peek('unknown', 0)).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });
});

describe('clientNetworkKey', () => {
  it('keeps IPv4 addresses and unwraps IPv4-mapped ones', () => {
    expect(clientNetworkKey('203.0.113.7')).toBe('203.0.113.7');
    expect(clientNetworkKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(clientNetworkKey('unknown')).toBe('unknown');
  });

  it('counts IPv6 addresses by their /64', () => {
    const key = '2001:db8:1:2::/64';
    expect(clientNetworkKey('2001:db8:1:2::1')).toBe(key);
    expect(clientNetworkKey('2001:0DB8:0001:0002:ffff:eeee:dddd:cccc')).toBe(key);
    expect(clientNetworkKey('2001:db8:1:2:a::b')).toBe(key);
    expect(clientNetworkKey('2001:db8:1:2::1%en0')).toBe(key);
    expect(clientNetworkKey('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(clientNetworkKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(clientNetworkKey('::1')).toBe('0:0:0:0::/64');
    expect(clientNetworkKey('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
  });

  it('leaves unreadable addresses as they are', () => {
    expect(clientNetworkKey('2001:db8::1::2')).toBe('2001:db8::1::2');
    expect(clientNetworkKey('2001:db8:1')).toBe('2001:db8:1');
    expect(clientNetworkKey('zz::1')).toBe('zz::1');
  });
});
