/**
 * Simple in-memory token bucket rate limiter for public, unauthenticated
 * endpoints (guest menus, public images). Per process – good enough to stop
 * naive scraping/flooding; put a reverse proxy limit in front for more.
 */
import type { IncomingMessage, ServerResponse } from 'http';

export interface RateLimiterOptions {
  /** Max burst size. */
  capacity: number;
  /** Tokens added per second. */
  refillPerSecond: number;
  /** Max tracked keys (oldest are evicted). */
  maxKeys?: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly options: RateLimiterOptions) {}

  /** Like `take` but without consuming a token (and without touching the bucket). */
  peek(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const { capacity, refillPerSecond } = this.options;
    const bucket = this.buckets.get(key);
    const tokens = bucket ? Math.min(capacity, bucket.tokens + ((now - bucket.updatedAt) / 1000) * refillPerSecond) : capacity;
    if (tokens >= 1) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: Math.ceil((1 - tokens) / refillPerSecond) };
  }

  /** Consumes one token; returns `{ allowed, retryAfterSeconds }`. */
  take(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const { capacity, refillPerSecond } = this.options;
    const bucket = this.buckets.get(key) ?? { tokens: capacity, updatedAt: now };
    bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.updatedAt) / 1000) * refillPerSecond);
    bucket.updatedAt = now;

    // Re-insert to keep Map order = least recently used first.
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
    if (this.buckets.size > (this.options.maxKeys ?? 10_000)) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true, retryAfterSeconds: 0 };
    }
    return { allowed: false, retryAfterSeconds: Math.ceil((1 - bucket.tokens) / refillPerSecond) };
  }

  /** Gives back one token taken by `take` (e.g. the attempt turned out not to count); never above the capacity. */
  refund(key: string, now = Date.now()): void {
    const bucket = this.buckets.get(key);
    if (!bucket) return;
    const { capacity, refillPerSecond } = this.options;
    bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.updatedAt) / 1000) * refillPerSecond + 1);
    bucket.updatedAt = now;
  }
}

/** Number of 16-bit groups an IPv6 part stands for (an embedded IPv4 address counts as two). */
function ipv6GroupCount(groups: readonly string[]): number {
  return groups.reduce((count, group) => count + (group.includes('.') ? 2 : 1), 0);
}

/**
 * The network a client address counts for: IPv4 addresses (also IPv4-mapped IPv6 ones) as they are, IPv6 addresses by
 * their /64 prefix (`2001:db8:1:2::/64`), since one connection usually gets a whole /64 and picks addresses from it
 * freely. Anything unreadable is returned unchanged.
 */
export function clientNetworkKey(ip: string): string {
  const address = ip.trim().toLowerCase().split('%')[0];
  if (!address.includes(':')) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (mapped) return mapped[1]!;
  const halves = address.split('::');
  if (halves.length > 2) return address;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - ipv6GroupCount(head) - ipv6GroupCount(tail);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return address;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const prefix = groups.slice(0, 4);
  if (prefix.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return address;
  return `${prefix.map((group) => parseInt(group, 16).toString(16)).join(':')}::/64`;
}

export type TrustProxySetting = { mode: 'none' } | { mode: 'hops'; hops: number } | { mode: 'cloudflare' };

/**
 * `TRUST_PROXY` (see docs/ENV.md): unset/`false` → socket address only (client headers
 * can't be spoofed, but behind a reverse proxy all clients share one bucket);
 * `true`/N → N-th `X-Forwarded-For` entry from the right (`true` = 1 = rightmost, i.e.
 * the address the nearest proxy saw), fallback `X-Real-IP`; `cloudflare` → `CF-Connecting-IP`.
 */
export function parseTrustProxy(value: string | undefined): TrustProxySetting {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === 'false' || normalized === '0') return { mode: 'none' };
  if (normalized === 'cloudflare') return { mode: 'cloudflare' };
  if (normalized === 'true') return { mode: 'hops', hops: 1 };
  const hops = Number(normalized);
  if (Number.isInteger(hops) && hops > 0) return { mode: 'hops', hops };
  console.warn(`[rateLimit] Invalid TRUST_PROXY value "${value}" – ignoring proxy headers (expected true, false, a number of hops or "cloudflare").`);
  return { mode: 'none' };
}

function firstHeader(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return (Array.isArray(value) ? value.join(',') : value)?.trim() || undefined;
}

let cachedTrustProxy: { raw: string | undefined; setting: TrustProxySetting } | null = null;

function trustProxyFromEnv(): TrustProxySetting {
  const raw = process.env.TRUST_PROXY;
  if (!cachedTrustProxy || cachedTrustProxy.raw !== raw) cachedTrustProxy = { raw, setting: parseTrustProxy(raw) };
  return cachedTrustProxy.setting;
}

let warnedUntrustedForwardedFor = false;

export function getClientIp(req: IncomingMessage, trustProxy: TrustProxySetting = trustProxyFromEnv()): string {
  const socketAddress = req.socket?.remoteAddress || 'unknown';
  switch (trustProxy.mode) {
    case 'cloudflare':
      return firstHeader(req, 'cf-connecting-ip')?.split(',')[0].trim() || socketAddress;
    case 'hops': {
      const entries = (firstHeader(req, 'x-forwarded-for') ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      // Fewer entries than hops → the leftmost one (all of them came through trusted proxies).
      if (entries.length > 0) return entries[Math.max(0, entries.length - trustProxy.hops)];
      return firstHeader(req, 'x-real-ip') || socketAddress;
    }
    default:
      if (!warnedUntrustedForwardedFor && req.headers['x-forwarded-for']) {
        warnedUntrustedForwardedFor = true;
        console.warn(
          '[rateLimit] Request has an X-Forwarded-For header but TRUST_PROXY is not set – rate limits use the socket address, so behind a reverse proxy all clients share one bucket. Set TRUST_PROXY=true (or the number of proxies / "cloudflare"), see docs/ENV.md.',
        );
      }
      return socketAddress;
  }
}

/** Applies the limiter; on rejection sends 429 and returns false. */
export function applyRateLimit(limiter: TokenBucketRateLimiter, req: IncomingMessage, res: ServerResponse, scope = ''): boolean {
  const result = limiter.take(`${scope}:${getClientIp(req)}`);
  if (result.allowed) return true;
  res.statusCode = 429;
  res.setHeader('Retry-After', String(result.retryAfterSeconds));
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }));
  return false;
}
