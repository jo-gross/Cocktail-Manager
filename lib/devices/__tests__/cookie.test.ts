import type { IncomingMessage } from 'http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_COOKIE, clearDeviceCookie, hasDeviceCookie, readDeviceToken, serializeDeviceCookie } from '@lib/devices/cookie';
import { appendSetCookie, isSecureRequest, readCookie } from '@lib/http/cookies';
import { isSameOriginRequest } from '@lib/http/sameOrigin';

const request = (headers: Record<string, string>, encrypted = false) => ({ headers, socket: { encrypted } }) as unknown as IncomingMessage;

describe('cm-device cookie', () => {
  it('is httpOnly, SameSite=Lax on path / with Max-Age, Secure only on https', () => {
    expect(serializeDeviceCookie('tok', 3600, true)).toBe(`${DEVICE_COOKIE}=tok; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax; Secure`);
    expect(serializeDeviceCookie('tok', 3600, false)).toBe(`${DEVICE_COOKIE}=tok; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax`);
    expect(clearDeviceCookie(false)).toBe(`${DEVICE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
  });

  it('is read among other cookies; an empty value counts as none', () => {
    expect(readDeviceToken(request({ cookie: `a=1; ${DEVICE_COOKIE}=tok; b=2` }))).toBe('tok');
    expect(hasDeviceCookie(request({ cookie: `${DEVICE_COOKIE}=` }))).toBe(false);
    expect(hasDeviceCookie(request({ cookie: `x${DEVICE_COOKIE}=tok` }))).toBe(false);
    expect(hasDeviceCookie(request({}))).toBe(false);
  });
});

describe('cookie helpers', () => {
  it('keep `=` inside values and decode them', () => {
    expect(readCookie('a=b=c; d=%20e', 'a')).toBe('b=c');
    expect(readCookie('a=b=c; d=%20e', 'd')).toBe(' e');
    expect(readCookie('a=%E0%A4%A', 'a')).toBe('%E0%A4%A');
    expect(readCookie(undefined, 'a')).toBeUndefined();
  });

  it('detect https directly or behind a TLS proxy', () => {
    expect(isSecureRequest(request({ 'x-forwarded-proto': 'https, http' }))).toBe(true);
    expect(isSecureRequest(request({ 'x-forwarded-proto': 'http' }, true))).toBe(false);
    expect(isSecureRequest(request({}, true))).toBe(true);
    expect(isSecureRequest(request({}))).toBe(false);
  });

  it('add a Set-Cookie header without dropping existing ones', () => {
    const headers = new Map<string, unknown>();
    const res = { getHeader: (name: string) => headers.get(name), setHeader: (name: string, value: unknown) => headers.set(name, value) };
    appendSetCookie(res as never, 'a=1');
    appendSetCookie(res as never, 'b=2');
    expect(headers.get('Set-Cookie')).toEqual(['a=1', 'b=2']);
  });
});

describe('isSameOriginRequest', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts same-origin browser requests and clients without browser headers', () => {
    expect(isSameOriginRequest(request({ host: 'bar.example', origin: 'https://bar.example', 'sec-fetch-site': 'same-origin' }))).toBe(true);
    expect(isSameOriginRequest(request({ host: 'bar.example' }))).toBe(true);
  });

  it('refuses cross-site requests and foreign origins', () => {
    expect(isSameOriginRequest(request({ host: 'bar.example', 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isSameOriginRequest(request({ host: 'bar.example', 'sec-fetch-site': 'same-site' }))).toBe(false);
    expect(isSameOriginRequest(request({ host: 'bar.example', origin: 'https://evil.example' }))).toBe(false);
    expect(isSameOriginRequest(request({ host: 'bar.example', origin: 'null' }))).toBe(false);
  });

  it('accepts the forwarded host and the configured public URL', () => {
    expect(isSameOriginRequest(request({ host: 'app:3000', 'x-forwarded-host': 'bar.example', origin: 'https://bar.example' }))).toBe(true);
    vi.stubEnv('BETTER_AUTH_URL', 'https://public.example');
    expect(isSameOriginRequest(request({ host: 'app:3000', origin: 'https://public.example' }))).toBe(true);
  });
});
