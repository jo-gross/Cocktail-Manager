/**
 * Bar devices (docs/DEVICES.md, stage D3): pairing (`/api/device/pair`), the device's own routes, the management in
 * Verwaltung → Geräte (v1), revocation of requests and open streams, the lifetime, attribution and the plan rules.
 * The generic suites (auth matrix, tenant isolation) cover the device caller over every operation.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import prisma from '../../../../prisma/prisma';
import { devicePairHandler, deviceSessionHandler, deviceUnpairHandler, PAIRING_FAILURES_PER_IP, resetPairingLimiter } from '@lib/devices/handlers';
import { deviceOperatorHandler, deviceProfilesHandler } from '@lib/devices/operatorHandlers';
import { PAIRING_FAILURE_BUDGET } from '@lib/devices/pairing';
import { DEVICE_IDLE_DAYS, DEVICE_MAX_LIFETIME_DAYS } from '@lib/devices/lifetime';
import { normalizePairingCode } from '@lib/devices/pairingCode';
import { hashDeviceToken, hashPairingCode } from '@lib/devices/secrets';
import { findActiveDevice } from '@lib/devices/deviceAuth';
import { attemptPin } from '@lib/devices/pinAttempt';
import { MAX_OPEN_PAIRING_CODES } from '@lib/devices/config';
import * as devicesApi from '@lib/api/v1/devices';
import { addHandler, collectionHandler as queueHandler, itemHandler as queueItemHandler, removeHandler } from '@lib/api/v1/queue';
import { cocktailsAddHandler, logsCollectionHandler, ownBookingsHandler } from '@lib/api/v1/statistics';
import { collectionHandler as auditLogsHandler } from '@lib/api/v1/auditLogs';
import { collectionHandler as stationsHandler } from '@lib/api/v1/stations';
import { collectionHandler as cardsHandler, itemHandler as cardHandler } from '@lib/api/v1/cards';
import { instanceWorkspaceHandler, workspaceHandler as entitlementHandler } from '@lib/api/v1/entitlements';
import { settingsHandler } from '@lib/api/v1/workspace';
import { DEFAULT_HEARTBEAT_MS, DEFAULT_MAX_STREAMS_PER_PRINCIPAL, DEFAULT_RECHECK_MS } from '@lib/events/hub';
import { getWorkspaceEventHub } from '@lib/events/stream';
import type { SnapshotWire } from '@lib/entitlements/snapshot';
import type { AuditLogDto } from '@lib/schemas/auditLogs';
import type { CardDto } from '@lib/schemas/cards';
import type { DeviceDto, DeviceProfilesDto, DeviceSessionDto, PairBrowserResult, PairingCodeCreated, PairingCodeDto, RevokeResult } from '@lib/schemas/devices';
import type { QueueItemDto } from '@lib/schemas/queue';
import type { CocktailStatisticItemDto, OwnBookingDto } from '@lib/schemas/statistics';
import { sessionCookie } from '@test/helpers/authFixtures';
import { deviceCookie, deviceCookieOf, seedDevice, seedPairingCode, setCookies } from '@test/helpers/devices';
import { operatorCookieOf, operatorCookies, seedOperatorSession, seedProfile, TEST_PIN } from '@test/helpers/profiles';
import { seedApiKey } from '@test/helpers/dbFixtures';
import { UNLIMITED, snapshotWire } from '@test/helpers/entitlements';
import { openStream } from '@test/helpers/eventStream';
import { seedContent } from '@test/helpers/fixtures/g3';
import { invokeHandler, type HandlerResult } from '@test/helpers/invokeHandler';
import { callAs, dataOf, errorCodeOf, roleUser, seedTenantPair, type Caller } from '@test/helpers/scenario';

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
/** What a browser sends with `fetch` from the app's own pages. */
const SAME_ORIGIN = { host: 'bar.test', origin: 'http://bar.test', 'sec-fetch-site': 'same-origin' };
const FAILED = { error: { code: 'PAIRING_FAILED', message: 'The code is invalid or has expired' } };

const pair = (code: unknown, headers: Record<string, string> = {}) =>
  invokeHandler(devicePairHandler, { method: 'POST', body: { code }, headers: { ...SAME_ORIGIN, ...headers } });
const session = (token?: string) => invokeHandler(deviceSessionHandler, { method: 'GET', headers: token ? deviceCookie(token) : {} });
const unpair = (token?: string, headers: Record<string, string> = SAME_ORIGIN, operatorToken?: string) =>
  invokeHandler(deviceUnpairHandler, {
    method: 'POST',
    headers: { ...headers, ...(token ? (operatorToken ? operatorCookies(token, operatorToken) : deviceCookie(token)) : {}) },
  });

/** Signs the profile of the bar's MANAGER member in on the device (unpairing needs such an operator). */
async function managerOperator(workspace: { workspace: { id: string }; users: Array<{ role: string; user: { id: string } }> }, deviceId: string) {
  const manager = workspace.users.find((user) => user.role === 'MANAGER')!;
  const profile = await seedProfile(workspace.workspace.id, { linkedUserId: manager.user.id, name: 'Chef' });
  return seedOperatorSession(deviceId, profile.id);
}

/** Unpairs the device as a MANAGER operator of its bar. */
async function unpairAsManager(workspace: Parameters<typeof managerOperator>[0], token: string) {
  const device = await deviceOf(token);
  return unpair(token, SAME_ORIGIN, await managerOperator(workspace, device.id));
}

/** Pairs and returns the token of the new `cm-device` cookie. */
async function pairedToken(code: string, headers: Record<string, string> = {}): Promise<string> {
  const result = await pair(code, headers);
  expect(result.status, JSON.stringify(result.json)).toBe(200);
  return deviceCookieOf(result)!.token;
}

const deviceOf = (token: string) => prisma.workspaceDevice.findUniqueOrThrow({ where: { tokenHash: hashDeviceToken(token) } });
const station = (workspaceId: string, name: string, sortOrder = 0) => prisma.barStation.create({ data: { workspaceId, name, sortOrder } });

function expectStatus(result: HandlerResult, status: number) {
  expect(result.status, JSON.stringify(result.json)).toBe(status);
}

const managed = () => vi.stubEnv('ENTITLEMENTS_MODE', 'managed');

/** Pushes a workspace snapshot: features and status as given, every limit unlimited except `devices` (absent unless set). */
async function plan(workspaceId: string, options: { features?: string[]; devices?: number | null; status?: SnapshotWire['status'] } = {}) {
  const current = await prisma.workspaceEntitlement.findUnique({ where: { workspaceId } });
  const snapshot = snapshotWire({
    planKey: 'test_plan',
    features: options.features ?? [],
    status: options.status ?? 'ACTIVE',
    limits: { ...UNLIMITED, ...(options.devices !== undefined ? { devices: options.devices } : {}) },
    version: (current?.version ?? 0) + 1,
  });
  const result = await callAs('master', instanceWorkspaceHandler, {
    method: 'PUT',
    query: { id: workspaceId },
    body: snapshot,
    headers: { 'x-cm-actor': 'admin@control-plane.test', 'x-cm-reason': 'test', 'idempotency-key': randomUUID() },
  });
  expectStatus(result, 200);
}

beforeEach(() => {
  resetPairingLimiter();
});

afterEach(() => {
  vi.unstubAllEnvs();
  getWorkspaceEventHub().configure({
    maxStreamsPerPrincipal: DEFAULT_MAX_STREAMS_PER_PRINCIPAL,
    heartbeatMs: DEFAULT_HEARTBEAT_MS,
    recheckMs: DEFAULT_RECHECK_MS,
  });
});

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

describe('POST /api/device/pair', () => {
  it('creates the device from the code: an httpOnly cookie for 90 days, the code used once, an audit entry of the device', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const terrace = await station(workspaceId, 'Terrasse');
    const { id: codeId, code } = await seedPairingCode(workspaceId, {
      device: { name: 'Tresen links', stationIds: [terrace.id], baseAccess: 'ORDER', groupMode: 'ONLY', allowShowAll: false, theme: 'dark' },
      createdById: manager.user.id,
    });

    // Forgiving input: lower case and a hyphen.
    const result = await pair(`${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase(), { 'user-agent': 'Mozilla/5.0 (iPad) Safari/605.1.15' });
    expectStatus(result, 200);
    expect(result.json).toEqual({ data: { workspaceId } });
    expect(result.headers['Cache-Control']).toBe('no-store');

    const cookie = deviceCookieOf(result)!;
    expect(cookie.attributes).toEqual(['Path=/', `Max-Age=${cookie.maxAge}`, 'HttpOnly', 'SameSite=Lax']);
    expect(cookie.maxAge).toBeGreaterThan((DEVICE_IDLE_DAYS * DAY) / 1000 - 60);
    expect(cookie.maxAge).toBeLessThanOrEqual((DEVICE_IDLE_DAYS * DAY) / 1000);

    const device = await prisma.workspaceDevice.findUniqueOrThrow({ where: { tokenHash: hashDeviceToken(cookie.token) }, include: { stations: true } });
    expect(device).toMatchObject({
      workspaceId,
      name: 'Tresen links',
      baseAccess: 'ORDER',
      groupMode: 'ONLY',
      allowShowAll: false,
      theme: 'dark',
      keepAwake: true,
      pairedByUserId: manager.user.id,
      revokedAt: null,
      userAgent: 'Mozilla/5.0 (iPad) Safari/605.1.15',
    });
    expect(device.stations.map((entry) => entry.stationId)).toEqual([terrace.id]);
    // Only a hash of the token is stored.
    expect(JSON.stringify(device)).not.toContain(cookie.token);
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: codeId } })).uses).toBe(1);
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceDevice', entityId: device.id } })).toMatchObject({
      action: 'CREATE',
      userId: null,
      deviceId: device.id,
    });

    // Behind a TLS proxy the cookie is Secure.
    const secure = await pair((await seedPairingCode(workspaceId)).code, { 'x-forwarded-proto': 'https' });
    expect(deviceCookieOf(secure)!.attributes).toContain('Secure');
  });

  it('answers every failure the same: unknown, malformed, expired, revoked, used up and a broken body', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const expired = await seedPairingCode(workspaceId, { expiresAt: new Date(Date.now() - 1000) });
    const revoked = await seedPairingCode(workspaceId, { revokedAt: new Date() });
    const usedUp = await seedPairingCode(workspaceId, { uses: 1 });

    const attempts: Array<() => Promise<HandlerResult>> = [
      () => pair('ZZZZ-ZZZZ'),
      () => pair('not a code'),
      () => pair(expired.code),
      () => pair(revoked.code),
      () => pair(usedUp.code),
      () => pair(42),
      () => invokeHandler(devicePairHandler, { method: 'POST', body: undefined, headers: SAME_ORIGIN }),
    ];
    for (const attempt of attempts) {
      const result = await attempt();
      expectStatus(result, 400);
      expect(result.json).toEqual(FAILED);
      expect(setCookies(result)).toEqual([]);
    }
    expect(await prisma.devicePairingFailure.count()).toBe(attempts.length);
    expect(await prisma.workspaceDevice.count()).toBe(0);
  });

  it('each device has its own single-use code; older multi-use codes are no longer accepted', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const single = await seedPairingCode(workspaceId, { device: { name: 'Kasse' } });
    expectStatus(await pair(single.code), 200);
    expect((await pair(single.code)).json).toEqual(FAILED);

    const multi = await seedPairingCode(workspaceId, { device: { name: 'Tablet' }, maxUses: 3, expiresAt: new Date(Date.now() + 60 * MINUTE) });
    expect((await pair(multi.code)).json).toEqual(FAILED);
    expectStatus(await pair((await seedPairingCode(workspaceId, { device: { name: 'Tablet' } })).code), 200);

    const names = (await prisma.workspaceDevice.findMany({ where: { workspaceId }, select: { name: true } })).map((device) => device.name).sort();
    expect(names).toEqual(['Kasse', 'Tablet']);
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: multi.id } })).uses).toBe(0);
  });

  it('pairing again revokes the device the browser held: one bar per device', async () => {
    const { a, b } = await seedTenantPair();
    const first = await pairedToken((await seedPairingCode(a.workspace.id, { device: { name: 'Alt' } })).code);
    const second = await pair((await seedPairingCode(b.workspace.id, { device: { name: 'Neu' } })).code, deviceCookie(first));
    expectStatus(second, 200);

    const old = await deviceOf(first);
    expect(old.revokedAt).not.toBeNull();
    const revocation = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'WorkspaceDevice', entityId: old.id, action: 'UPDATE' } });
    expect(revocation).toMatchObject({ workspaceId: a.workspace.id, userId: null, deviceId: old.id, snapshot: { reason: 'paired again' } });
    expect((await session(first)).json).toEqual({ data: null });
    expect(dataOf<DeviceSessionDto>(await session(deviceCookieOf(second)!.token))).toMatchObject({
      device: { name: 'Neu' },
      workspace: { id: b.workspace.id },
    });
  });

  it('refuses cross-site requests before counting an attempt', async () => {
    const { a } = await seedTenantPair();
    const valid = await seedPairingCode(a.workspace.id);
    for (const headers of [
      { host: 'bar.test', origin: 'https://evil.test' },
      { host: 'bar.test', 'sec-fetch-site': 'cross-site' },
    ]) {
      const result = await invokeHandler(devicePairHandler, { method: 'POST', body: { code: valid.code }, headers });
      expectStatus(result, 403);
      expect(setCookies(result)).toEqual([]);
    }
    expect(await prisma.devicePairingFailure.count()).toBe(0);
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: valid.id } })).uses).toBe(0);
  });

  it(`limits the failed attempts per IP to ${PAIRING_FAILURES_PER_IP}, then 429 with Retry-After, valid codes included`, async () => {
    const { a } = await seedTenantPair();
    const valid = await seedPairingCode(a.workspace.id);
    for (let attempt = 0; attempt < PAIRING_FAILURES_PER_IP; attempt++) expectStatus(await pair('ZZZZ-ZZZZ'), 400);

    const limited = await pair(valid.code);
    expectStatus(limited, 429);
    expect(errorCodeOf(limited)).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(limited.headers['Retry-After'])).toBeGreaterThan(0);
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: valid.id } })).uses).toBe(0);
  });

  it('counts no successful pairing against the IP: a venue pairs more tablets than the allowance from one network', async () => {
    const { a } = await seedTenantPair();
    const tablets = PAIRING_FAILURES_PER_IP + 5;
    for (let index = 0; index < tablets; index++) {
      const code = await seedPairingCode(a.workspace.id, { device: { name: `Tablet ${index + 1}` } });
      expectStatus(await pair(code.code), 200);
    }
    expect(await prisma.workspaceDevice.count({ where: { workspaceId: a.workspace.id, revokedAt: null } })).toBe(tablets);

    // The whole allowance of failures is still there.
    for (let failure = 0; failure < PAIRING_FAILURES_PER_IP; failure++) expectStatus(await pair('ZZZZ-ZZZZ'), 400);
    expectStatus(await pair('ZZZZ-ZZZZ'), 429);
  });

  it(`stops all pairing at ${PAIRING_FAILURE_BUDGET} failures on the instance within 10 minutes, valid codes included`, async () => {
    const { a } = await seedTenantPair();
    const valid = await seedPairingCode(a.workspace.id);
    await prisma.devicePairingFailure.createMany({ data: Array.from({ length: PAIRING_FAILURE_BUDGET - 1 }, () => ({ createdAt: new Date() })) });

    // The last failure within the budget is still answered …
    expect((await pair('ZZZZ-ZZZZ')).json).toEqual(FAILED);
    expect(await prisma.devicePairingFailure.count()).toBe(PAIRING_FAILURE_BUDGET);
    // … from then on every attempt is refused, valid codes included.
    const refused = await pair(valid.code);
    expectStatus(refused, 429);
    expect(errorCodeOf(refused)).toBe('TOO_MANY_ATTEMPTS');
    expect(refused.headers['Retry-After']).toBe('60');
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: valid.id } })).uses).toBe(0);

    // Older failures do not count; the next failure cleans them up.
    await prisma.devicePairingFailure.updateMany({ data: { createdAt: new Date(Date.now() - 11 * MINUTE) } });
    expectStatus(await pair(valid.code), 200);
    expectStatus(await pair('ZZZZ-ZZZZ'), 400);
    expect(await prisma.devicePairingFailure.count()).toBe(1);
  });

  it('ENTITLEMENTS_MODE=managed: needs the devices feature and room in the limit; refusals consume nothing', async () => {
    managed();
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const code = await seedPairingCode(workspaceId);
    const next = await seedPairingCode(workspaceId);

    await plan(workspaceId, { features: [] });
    const missing = await pair(code.code);
    expectStatus(missing, 402);
    expect(errorCodeOf(missing)).toBe('PLAN_FEATURE_MISSING');

    await plan(workspaceId, { features: ['devices'], devices: 1 });
    expectStatus(await pair(code.code), 200);
    const full = await pair(next.code);
    expectStatus(full, 402);
    expect(errorCodeOf(full)).toBe('PLAN_LIMIT_REACHED');
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: code.id } })).uses).toBe(1);
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: next.id } })).uses).toBe(0);
    expect(await prisma.workspaceDevice.count({ where: { workspaceId } })).toBe(1);
    // A plan refusal is not a guess: the failure budget stays untouched.
    expect(await prisma.devicePairingFailure.count()).toBe(0);

    // Revoked devices do not count.
    await prisma.workspaceDevice.updateMany({ where: { workspaceId }, data: { revokedAt: new Date() } });
    expectStatus(await pair(next.code), 200);
    // Without a devices limit (older control planes) the feature is enough.
    await plan(workspaceId, { features: ['devices'] });
    expectStatus(await pair((await seedPairingCode(workspaceId)).code), 200);
  });
});

// ---------------------------------------------------------------------------
// The device's own routes
// ---------------------------------------------------------------------------

describe('GET /api/device', () => {
  it('answers null without a device and makes the browser forget an unknown, revoked or expired one', async () => {
    const { a } = await seedTenantPair();
    const none = await session();
    expectStatus(none, 200);
    expect(none.json).toEqual({ data: null });
    expect(none.headers['Cache-Control']).toBe('no-store');
    expect(setCookies(none)).toEqual([]);

    const revoked = await seedDevice(a.workspace.id, { revokedAt: new Date() });
    const expired = await seedDevice(a.workspace.id, { pairedAt: new Date(Date.now() - 100 * DAY), expiresAt: new Date(Date.now() - DAY) });
    for (const token of ['A'.repeat(43), revoked.token, expired.token]) {
      const result = await session(token);
      expect(result.json).toEqual({ data: null });
      expect(deviceCookieOf(result)).toMatchObject({ token: '', maxAge: 0 });
    }
  });

  it('gives the device its configuration, the basics of its bar, its stations and the plan, never member data', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const bar = await prisma.barStation.create({ data: { workspaceId, name: 'Bar', color: '#e5484d', sortOrder: 0 } });
    const terrace = await station(workspaceId, 'Terrasse', 1);
    await prisma.workspaceSetting.createMany({
      data: [
        { workspaceId, setting: 'timezone', value: 'Europe/Berlin' },
        { workspaceId, setting: 'translations', value: JSON.stringify({ de: { secret: 'Nur für Mitglieder' } }) },
      ],
    });
    const device = await seedDevice(workspaceId, { name: 'Tresen', stationIds: [terrace.id, bar.id], baseAccess: 'ORDER' });

    const result = await session(device.token);
    expectStatus(result, 200);
    expect(dataOf<DeviceSessionDto>(result)).toEqual({
      device: {
        id: device.id,
        name: 'Tresen',
        access: 'order',
        baseAccess: 'ORDER',
        requireOperator: false,
        stationIds: [terrace.id, bar.id],
        groupMode: 'ALL',
        allowShowAll: true,
        queueFilter: 'ALL',
        language: null,
        theme: null,
        keepAwake: true,
        expiresAt: expect.any(String),
      },
      workspace: { id: workspaceId, name: 'Tenant A', setupCompletedAt: null, publicSlug: null, settings: { timezone: 'Europe/Berlin' } },
      stations: [
        { id: bar.id, name: 'Bar', color: '#e5484d', sortOrder: 0, groupCount: 0 },
        { id: terrace.id, name: 'Terrasse', color: null, sortOrder: 1, groupCount: 0 },
      ],
      plan: { status: 'ACTIVE', devicesIncluded: true },
      operator: null,
      profilesAvailable: false,
    });
    const text = JSON.stringify(result.json);
    for (const member of a.users) {
      expect(text).not.toContain(member.user.email!);
      expect(text).not.toContain(member.user.id);
    }
    expect(text).not.toContain('Nur für Mitglieder');
  });

  it('extends the access at most daily, never past 365 days after pairing, and records the use every 5 minutes', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const pairedAt = new Date(Date.now() - 10 * DAY);
    const device = await seedDevice(workspaceId, {
      pairedAt,
      expiresAt: new Date(pairedAt.getTime() + DEVICE_IDLE_DAYS * DAY),
      lastSeenAt: new Date(Date.now() - 6 * MINUTE),
    });

    const renewed = await session(device.token);
    const cookie = deviceCookieOf(renewed)!;
    expect(cookie.token).toBe(device.token);
    expect(cookie.maxAge).toBeGreaterThan((DEVICE_IDLE_DAYS * DAY) / 1000 - 60);
    const row = await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.expiresAt.getTime()).toBeGreaterThan(Date.now() + (DEVICE_IDLE_DAYS - 1) * DAY);
    expect(row.lastSeenAt!.getTime()).toBeGreaterThan(Date.now() - MINUTE);

    // Right after: nothing to write, no new cookie.
    const again = await session(device.token);
    expect(deviceCookieOf(again)).toBeUndefined();
    expect(await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).toMatchObject({
      expiresAt: row.expiresAt,
      lastSeenAt: row.lastSeenAt,
    });

    // Close to the cap the expiry ends exactly 365 days after pairing …
    const longAgo = new Date(Date.now() - 300 * DAY);
    const old = await seedDevice(workspaceId, { pairedAt: longAgo, expiresAt: new Date(Date.now() + 10 * DAY) });
    await session(old.token);
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: old.id } })).expiresAt).toEqual(
      new Date(longAgo.getTime() + DEVICE_MAX_LIFETIME_DAYS * DAY),
    );
    // … and then the device has to pair again.
    const tooOld = await seedDevice(workspaceId, { pairedAt: new Date(Date.now() - 366 * DAY), expiresAt: new Date(Date.now() - DAY) });
    expect((await session(tooOld.token)).json).toEqual({ data: null });
    expectStatus(await callAs({ deviceToken: tooOld.token }, queueHandler, { method: 'GET', query: { workspaceId } }), 401);
  });
});

describe('POST /api/device/unpair', () => {
  it('only starts a manager session for unpairing from the profile picker', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const device = await seedDevice(workspaceId, { baseAccess: 'LOCKED' });
    const staff = await seedProfile(workspaceId);
    const manager = await seedProfile(workspaceId, { linkedUserId: roleUser(a, 'MANAGER').user.id, pin: '918426' });
    const signInForUnpair = (profileId: string, pin: string) =>
      invokeHandler(deviceOperatorHandler, {
        method: 'POST',
        headers: { ...SAME_ORIGIN, ...deviceCookie(device.token) },
        body: { profileId, pin, managerOnly: true },
      });

    const refused = await signInForUnpair(staff.id, TEST_PIN);
    expectStatus(refused, 403);
    expect(errorCodeOf(refused)).toBe('OPERATOR_REQUIRED');
    expect(operatorCookieOf(refused)).toBeUndefined();
    expect(await prisma.deviceOperatorSession.count({ where: { deviceId: device.id } })).toBe(0);

    const signedIn = await signInForUnpair(manager.id, '918426');
    expectStatus(signedIn, 200);
    expect((await unpair(device.token, SAME_ORIGIN, operatorCookieOf(signedIn)!.token)).json).toEqual({ data: { unpaired: true } });
  });

  it('a MANAGER operator unpairs the device: it is revoked, the cookies are cleared and its access ends', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const device = await seedDevice(workspaceId);
    const operatorToken = await managerOperator(a, device.id);

    // Not from another site.
    expectStatus(await unpair(device.token, { host: 'bar.test', 'sec-fetch-site': 'cross-site' }, operatorToken), 403);
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).revokedAt).toBeNull();

    // Without an operator, or with one below MANAGER, the device stays paired (and keeps its cookie).
    const staff = await seedProfile(workspaceId);
    for (const token of [undefined, await seedOperatorSession(device.id, staff.id)]) {
      const refused = await unpair(device.token, SAME_ORIGIN, token);
      expectStatus(refused, 403);
      expect(errorCodeOf(refused)).toBe('OPERATOR_REQUIRED');
      expect(deviceCookieOf(refused)).toBeUndefined();
    }
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).revokedAt).toBeNull();

    const manager = roleUser(a, 'MANAGER');
    const result = await unpair(device.token, SAME_ORIGIN, operatorToken);
    expect(result.json).toEqual({ data: { unpaired: true } });
    expect(deviceCookieOf(result)).toMatchObject({ token: '', maxAge: 0 });
    expect(operatorCookieOf(result)).toMatchObject({ token: '', maxAge: 0 });
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).revokedAt).not.toBeNull();
    // The member is accountable; the profile stays out while the bar does not attribute profiles.
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceDevice', entityId: device.id, action: 'UPDATE' } })).toMatchObject({
      userId: manager.user.id,
      deviceId: device.id,
      profileId: null,
      snapshot: { reason: 'unpaired' },
    });
    expect(await prisma.deviceOperatorSession.count({ where: { deviceId: device.id, endedAt: null } })).toBe(0);
    expectStatus(await callAs({ deviceToken: device.token }, queueHandler, { method: 'GET', query: { workspaceId } }), 401);

    expect((await unpair(device.token, SAME_ORIGIN, operatorToken)).json).toEqual({ data: { unpaired: false } });
    expect((await unpair()).json).toEqual({ data: { unpaired: false } });
  });
});

// ---------------------------------------------------------------------------
// Requests of a device
// ---------------------------------------------------------------------------

describe('requests of a device', () => {
  it('works the bar as the device: queue with origin and station, in progress, booking, own bookings', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const { cocktail } = await seedContent(workspaceId);
    const terrace = await station(workspaceId, 'Terrasse');
    const bar = await station(workspaceId, 'Bar', 1);
    const device = await seedDevice(workspaceId, { name: 'Tresen', stationIds: [terrace.id, bar.id] });
    const asDevice = { deviceToken: device.token };

    // Without a target in the body ("Für") the device records its own (first) station.
    const added = await callAs(asDevice, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
    expectStatus(added, 200);
    const [entry] = dataOf<QueueItemDto[]>(added);
    expect(entry).toMatchObject({ origin: { kind: 'device', id: device.id, name: 'Tresen' }, stationId: terrace.id });
    expect(await prisma.cocktailQueue.findUniqueOrThrow({ where: { id: entry!.id } })).toMatchObject({ createdByUserId: null, createdByDeviceId: device.id });

    const started = await callAs(asDevice, queueItemHandler, { method: 'PUT', query: { ...query, queueItemId: entry!.id }, body: { inProgress: true } });
    expectStatus(started, 200);
    expect(dataOf<QueueItemDto>(started).inProgressBy).toMatchObject({ kind: 'device', id: device.id, name: 'Tresen' });

    const booked = await callAs(asDevice, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, queueItemId: entry!.id } });
    expectStatus(booked, 200);
    expect(dataOf<CocktailStatisticItemDto>(booked)).toMatchObject({ user: null, device: { id: device.id, name: 'Tresen' } });
    expect(await prisma.cocktailQueue.count({ where: { workspaceId } })).toBe(0);

    // A person's booking is not one of the device's.
    const user = roleUser(a, 'USER');
    expectStatus(await callAs(user, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, ignoreQueue: true } }), 200);
    const own = dataOf<OwnBookingDto[]>(await callAs(asDevice, ownBookingsHandler, { method: 'GET', query }));
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ cocktail: { id: cocktail.id } });
    expect(JSON.stringify(own)).not.toContain(user.user.id);
    expect(dataOf<OwnBookingDto[]>(await callAs(user, ownBookingsHandler, { method: 'GET', query }))).toHaveLength(1);

    // Rejecting needs `bar` as well.
    await callAs(asDevice, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
    expectStatus(await callAs(asDevice, removeHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } }), 200);
  });

  it('`requireOperator` forces read: the device sees the queue but cannot queue or book', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const { cocktail } = await seedContent(workspaceId);
    const locked = { deviceToken: (await seedDevice(workspaceId, { baseAccess: 'BAR', requireOperator: true })).token };
    const ordering = { deviceToken: (await seedDevice(workspaceId, { baseAccess: 'ORDER' })).token };

    expectStatus(await callAs(locked, queueHandler, { method: 'GET', query }), 200);
    for (const [caller, handler] of [
      [locked, addHandler],
      [locked, cocktailsAddHandler],
      [ordering, cocktailsAddHandler],
    ] as const) {
      const refused = await callAs(caller, handler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
      expectStatus(refused, 403);
      expect(refused.json).toMatchObject({ error: { code: 'FORBIDDEN', message: 'The device access does not allow this operation' } });
    }
    expectStatus(await callAs(ordering, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } }), 200);
  });

  it('a personal session always wins: the device cookie is not read then', async () => {
    const { a, b } = await seedTenantPair();
    const { cocktail } = await seedContent(a.workspace.id);
    const lastSeenAt = new Date(Date.now() - 60 * MINUTE);
    const deviceOfB = await seedDevice(b.workspace.id, { lastSeenAt });
    const user = roleUser(a, 'USER');
    const both = { cookie: `better-auth.session_token=${user.sessionToken}; cm-device=${deviceOfB.token}` };

    const added = await invokeHandler(addHandler, { method: 'POST', query: { workspaceId: a.workspace.id }, body: { cocktailId: cocktail.id }, headers: both });
    expectStatus(added, 200);
    expect(dataOf<QueueItemDto[]>(added)[0]!.origin).toMatchObject({ kind: 'user', id: user.user.id });
    // A person who is no member of B does not become B's device.
    expectStatus(await invokeHandler(queueHandler, { method: 'GET', query: { workspaceId: b.workspace.id }, headers: both }), 403);
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: deviceOfB.id } })).lastSeenAt).toEqual(lastSeenAt);
  });

  it('records the station of queue entries: one of the bar from the body, else the first station of a device', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const { cocktail } = await seedContent(workspaceId);
    const terrace = await station(workspaceId, 'Terrasse');
    const foreign = await station(b.workspace.id, 'Fremd');
    const user = roleUser(a, 'USER');

    const chosen = await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, stationId: terrace.id } });
    expect(dataOf<QueueItemDto[]>(chosen)[0]).toMatchObject({ stationId: terrace.id, origin: { kind: 'user' } });
    const refused = await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, stationId: foreign.id } });
    expectStatus(refused, 400);
    expect(errorCodeOf(refused)).toBe('INVALID_REFERENCE');
    // Without a station the field is left out.
    const without = await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
    expect(dataOf<QueueItemDto[]>(without)[0]).not.toHaveProperty('stationId');
    // A device without stations records none, unless the body names one ("Für", see queueTargets.integration.test.ts).
    const stationless = await seedDevice(workspaceId);
    const byDevice = await callAs({ deviceToken: stationless.token }, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
    expect(dataOf<QueueItemDto[]>(byDevice)[0]).not.toHaveProperty('stationId');
    const chosenByDevice = await callAs({ deviceToken: stationless.token }, addHandler, {
      method: 'POST',
      query,
      body: { cocktailId: cocktail.id, stationId: terrace.id },
    });
    expect(dataOf<QueueItemDto[]>(chosenByDevice)[0]).toMatchObject({ stationId: terrace.id, origin: { kind: 'device', id: stationless.id } });
  });

  it('names the device in queue entries, bookings and audit entries, also after it was revoked', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const { cocktail } = await seedContent(workspaceId);
    const token = await pairedToken((await seedPairingCode(workspaceId, { device: { name: 'Kasse' }, createdById: manager.user.id })).code);
    const device = await deviceOf(token);

    await callAs({ deviceToken: token }, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
    await callAs({ deviceToken: token }, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, ignoreQueue: true } });
    expectStatus(await unpairAsManager(a, token), 200);

    const queue = dataOf<QueueItemDto[]>(await callAs(manager, queueHandler, { method: 'GET', query }));
    expect(queue[0]!.origin).toMatchObject({ kind: 'device', id: device.id, name: 'Kasse' });
    const logs = dataOf<CocktailStatisticItemDto[]>(await callAs(manager, logsCollectionHandler, { method: 'GET', query }));
    expect(logs[0]).toMatchObject({ user: null, device: { id: device.id, name: 'Kasse' } });
    expect(
      dataOf<CocktailStatisticItemDto[]>(await callAs(manager, logsCollectionHandler, { method: 'GET', query: { ...query, search: 'kas' } })),
    ).toHaveLength(1);
    const audit = dataOf<AuditLogDto[]>(
      await callAs(manager, auditLogsHandler, { method: 'GET', query: { ...query, entityType: 'WorkspaceDevice', entityId: device.id } }),
    );
    // Unpaired by the MANAGER operator (the member), paired by the device itself.
    expect(audit.map((entry) => [entry.action, entry.user?.id ?? null, entry.device])).toEqual([
      ['UPDATE', manager.user.id, { id: device.id, name: 'Kasse' }],
      ['CREATE', null, { id: device.id, name: 'Kasse' }],
    ]);
  });
});

// ---------------------------------------------------------------------------
// Revocation
// ---------------------------------------------------------------------------

describe('revocation', () => {
  it('is instant for requests', async () => {
    const { a } = await seedTenantPair();
    const query = { workspaceId: a.workspace.id };
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(a.workspace.id);
    expectStatus(await callAs({ deviceToken: device.token }, queueHandler, { method: 'GET', query }), 200);

    const revoked = await callAs(manager, devicesApi.itemHandler, { method: 'DELETE', query: { ...query, deviceId: device.id } });
    expect(dataOf<RevokeResult>(revoked)).toEqual({ count: 1 });
    expectStatus(await callAs({ deviceToken: device.token }, queueHandler, { method: 'GET', query }), 401);
    expect(dataOf<RevokeResult>(await callAs(manager, devicesApi.itemHandler, { method: 'DELETE', query: { ...query, deviceId: device.id } }))).toEqual({
      count: 0,
    });
  });

  it('ends the open streams of the device at once; a changed configuration sends `event: device`', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const tresen = await seedDevice(workspaceId, { name: 'Tresen' });
    const kasse = await seedDevice(workspaceId, { name: 'Kasse' });
    const person = openStream(sessionCookie(roleUser(a, 'USER').sessionToken), workspaceId);
    const tresenStream = openStream(deviceCookie(tresen.token), workspaceId);
    const kasseStream = openStream(deviceCookie(kasse.token), workspaceId);
    const streams = [person, tresenStream, kasseStream];
    try {
      await vi.waitFor(() => expect(streams.every((stream) => stream.events('queue').length === 1)).toBe(true));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));

      const patched = await callAs(manager, devicesApi.itemHandler, {
        method: 'PATCH',
        query: { workspaceId, deviceId: tresen.id },
        body: { name: 'Tresen links' },
      });
      expectStatus(patched, 200);
      await vi.waitFor(() => expect(tresenStream.events('device')).toEqual([{ deviceId: tresen.id }]));
      expect(kasseStream.events('device')).toEqual([]);
      expect(tresenStream.state.ended).toBe(false);

      // Without waiting for the periodic check (60 s): the revocation notifies the stream.
      await callAs(manager, devicesApi.itemHandler, { method: 'DELETE', query: { workspaceId, deviceId: tresen.id } });
      await vi.waitFor(() => expect(tresenStream.state.ended).toBe(true), { timeout: 5000 });
      expect(tresenStream.events('revoked')).toEqual([{ reason: 'DEVICE_REVOKED' }]);
      expect(kasseStream.state.ended).toBe(false);

      // "Alle Geräte abmelden" ends every device stream; persons keep theirs.
      expect(dataOf<RevokeResult>(await callAs(manager, devicesApi.revokeAllHandler, { method: 'POST', query: { workspaceId } }))).toEqual({ count: 1 });
      await vi.waitFor(() => expect(kasseStream.state.ended).toBe(true), { timeout: 5000 });
      expect(kasseStream.events('revoked')).toEqual([{ reason: 'DEVICE_REVOKED' }]);
      expect(person.state.ended).toBe(false);
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
  });

  it('ends a stream when the device unpairs, or expires (periodic check)', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    getWorkspaceEventHub().configure({ recheckMs: 100 });
    const leaving = await seedDevice(workspaceId);
    const expiring = await seedDevice(workspaceId);
    const leavingStream = openStream(deviceCookie(leaving.token), workspaceId);
    const expiringStream = openStream(deviceCookie(expiring.token), workspaceId);
    try {
      await vi.waitFor(() => expect([leavingStream, expiringStream].every((stream) => stream.events('queue').length === 1)).toBe(true));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));

      expectStatus(await unpairAsManager(a, leaving.token), 200);
      await leavingStream.done;
      expect(leavingStream.events('revoked')).toEqual([{ reason: 'DEVICE_REVOKED' }]);

      await prisma.workspaceDevice.update({ where: { id: expiring.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await expiringStream.done;
      expect(expiringStream.events('revoked')).toEqual([{ reason: 'DEVICE_EXPIRED' }]);
    } finally {
      await Promise.all([leavingStream, expiringStream].map((stream) => stream.close()));
    }
  });

  it('refuses a stream of a device for another bar', async () => {
    const { a, b } = await seedTenantPair();
    const stream = openStream(deviceCookie((await seedDevice(b.workspace.id)).token), a.workspace.id);
    await stream.done;
    expect(stream.state.status).toBe(403);
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Management (Verwaltung → Geräte)
// ---------------------------------------------------------------------------

describe('management of devices and codes', () => {
  it('creates a pairing code shown once with its link and QR code, stored as HMAC and audited', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const terrace = await station(workspaceId, 'Terrasse');

    const created = await callAs(manager, devicesApi.pairingCodesHandler, {
      method: 'POST',
      query,
      body: { device: { name: ' Tresen ', stationIds: [terrace.id] } },
      headers: { origin: 'https://bar.example' },
    });
    expectStatus(created, 200);
    expect(created.headers['Cache-Control']).toBe('no-store');
    const result = dataOf<PairingCodeCreated>(created);
    expect(result.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(result.url).toBe(`https://bar.example/geraet#code=${result.code}`);
    expect(result.qrSvg).toMatch(/^<svg[^>]*xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(result.pairingCode).toMatchObject({
      maxUses: 1,
      uses: 0,
      createdBy: { id: manager.user.id, name: manager.user.name },
      template: { name: 'Tresen', stationIds: [terrace.id], baseAccess: 'BAR', requireOperator: false, groupMode: 'ALL', keepAwake: true },
    });
    const validFor = Date.parse(result.pairingCode.expiresAt) - Date.now();
    expect(validFor).toBeGreaterThan(14 * MINUTE);
    expect(validFor).toBeLessThanOrEqual(15 * MINUTE);

    const row = await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: result.pairingCode.id } });
    expect(row.codeHash).toBe(hashPairingCode(normalizePairingCode(result.code)!));
    expect(JSON.stringify(row)).not.toContain(normalizePairingCode(result.code)!);
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'DevicePairingCode', entityId: row.id } })).toMatchObject({
      action: 'CREATE',
      userId: manager.user.id,
    });

    // Listed without the code; gone once used.
    const listed = dataOf<PairingCodeDto[]>(await callAs(manager, devicesApi.pairingCodesHandler, { method: 'GET', query }));
    expect(listed.map((code) => code.id)).toEqual([row.id]);
    expect(JSON.stringify(listed)).not.toContain(result.code);
    expectStatus(await pair(result.code), 200);
    expect(dataOf<PairingCodeDto[]>(await callAs(manager, devicesApi.pairingCodesHandler, { method: 'GET', query }))).toEqual([]);

    // Without an Origin header the link uses the public URL of the app.
    const plain = dataOf<PairingCodeCreated>(
      await callAs(manager, devicesApi.pairingCodesHandler, { method: 'POST', query, body: { device: { name: 'Kasse' } } }),
    );
    expect(plain.url).toBe(`http://localhost:3000/geraet#code=${plain.code}`);
  });

  it('validates codes: stations of the bar, single use and 15 minutes, at most 50 open codes', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const create = (body: unknown) => callAs(manager, devicesApi.pairingCodesHandler, { method: 'POST', query, body });

    const foreign = await station(b.workspace.id, 'Fremd');
    const refused = await create({ device: { name: 'Tablet', stationIds: [foreign.id] } });
    expectStatus(refused, 400);
    expect(errorCodeOf(refused)).toBe('INVALID_REFERENCE');
    expectStatus(await create({ device: { name: 'Tablet' }, validMinutes: 16 }), 400);
    expectStatus(await create({ device: { name: 'Tablet' }, maxUses: 2 }), 400);

    const created = dataOf<PairingCodeCreated>(await create({ device: { name: 'Tablet' } }));
    expect(created.pairingCode.maxUses).toBe(1);
    expect(Date.parse(created.pairingCode.expiresAt) - Date.now()).toBeGreaterThan(14 * MINUTE);

    // Expired, revoked and used-up codes do not count toward the open codes.
    await seedPairingCode(workspaceId, { expiresAt: new Date(Date.now() - 1000) });
    await seedPairingCode(workspaceId, { revokedAt: new Date() });
    await seedPairingCode(workspaceId, { uses: 1 });
    for (let index = 1; index < MAX_OPEN_PAIRING_CODES; index++) await seedPairingCode(workspaceId);
    const tooMany = await create({ device: { name: 'Tablet' } });
    expectStatus(tooMany, 409);
    expect(errorCodeOf(tooMany)).toBe('PAIRING_CODE_LIMIT_REACHED');
  });

  it('revokes a pairing code: it then fails like an unknown code, devices paired with it stay', async () => {
    const { a, b } = await seedTenantPair();
    const query = { workspaceId: a.workspace.id };
    const manager = roleUser(a, 'MANAGER');
    const code = await seedPairingCode(a.workspace.id);
    const token = await pairedToken((await seedPairingCode(a.workspace.id)).code);

    const revoke = (codeId: string) => callAs(manager, devicesApi.pairingCodeItemHandler, { method: 'DELETE', query: { ...query, codeId } });
    expect(dataOf<RevokeResult>(await revoke(code.id))).toEqual({ count: 1 });
    expect(dataOf<RevokeResult>(await revoke(code.id))).toEqual({ count: 0 });
    expectStatus(await revoke((await seedPairingCode(b.workspace.id)).id), 404);
    expect((await pair(code.code)).json).toEqual(FAILED);
    expect(dataOf<DeviceSessionDto>(await session(token))).not.toBeNull();
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'DevicePairingCode', entityId: code.id, action: 'UPDATE' } })).toMatchObject({
      userId: manager.user.id,
    });
  });

  it('lists, configures and revokes devices; revoked and expired ones stay listed with their status', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const terrace = await station(workspaceId, 'Terrasse');
    const active = await seedDevice(workspaceId, { name: 'B-Tresen', pairedByUserId: manager.user.id });
    await seedDevice(workspaceId, { name: 'A-Alt', pairedAt: new Date(Date.now() - 100 * DAY), expiresAt: new Date(Date.now() - DAY) });
    const revoked = await seedDevice(workspaceId, { name: 'C-Weg', revokedAt: new Date() });
    await seedDevice(b.workspace.id, { name: 'Fremd' });

    const list = dataOf<DeviceDto[]>(await callAs(manager, devicesApi.collectionHandler, { method: 'GET', query }));
    expect(list.map((device) => [device.name, device.status])).toEqual([
      ['B-Tresen', 'active'],
      ['A-Alt', 'expired'],
      ['C-Weg', 'revoked'],
    ]);
    expect(list[0]).toMatchObject({ id: active.id, access: 'bar', baseAccess: 'BAR', pairedBy: { id: manager.user.id, name: manager.user.name } });
    expect(JSON.stringify(list)).not.toContain(manager.user.email!);
    expect(JSON.stringify(list)).not.toContain('tokenHash');
    expect(
      dataOf<DeviceDto[]>(await callAs(manager, devicesApi.collectionHandler, { method: 'GET', query: { ...query, status: 'active' } })).map((d) => d.name),
    ).toEqual(['B-Tresen']);

    const configure = (deviceId: string, body: unknown) => callAs(manager, devicesApi.itemHandler, { method: 'PATCH', query: { ...query, deviceId }, body });
    const patched = await configure(active.id, {
      name: 'Tresen links',
      stationIds: [terrace.id],
      baseAccess: 'VIEW',
      groupMode: 'ONLY',
      allowShowAll: false,
      queueFilter: 'STATION',
      language: 'en',
    });
    expectStatus(patched, 200);
    expect(dataOf<DeviceDto>(patched)).toMatchObject({
      name: 'Tresen links',
      stationIds: [terrace.id],
      baseAccess: 'VIEW',
      access: 'read',
      queueFilter: 'STATION',
    });
    // The device follows at once.
    expect(dataOf<DeviceSessionDto>(await session(active.token)).device).toMatchObject({
      name: 'Tresen links',
      access: 'read',
      stationIds: [terrace.id],
      language: 'en',
    });
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceDevice', entityId: active.id, action: 'UPDATE' } })).toMatchObject({
      userId: manager.user.id,
    });

    expect(errorCodeOf(await configure(active.id, { stationIds: [(await station(b.workspace.id, 'Fremd')).id] }))).toBe('INVALID_REFERENCE');
    expect(errorCodeOf(await configure(revoked.id, { name: 'Wieder da' }))).toBe('DEVICE_REVOKED');
    expectStatus(await configure((await seedDevice(b.workspace.id)).id, { name: 'Fremd' }), 404);

    expect(dataOf<RevokeResult>(await callAs(manager, devicesApi.itemHandler, { method: 'DELETE', query: { ...query, deviceId: active.id } }))).toEqual({
      count: 1,
    });
    expect(dataOf<DeviceDto[]>(await callAs(manager, devicesApi.collectionHandler, { method: 'GET', query })).find((d) => d.id === active.id)?.status).toBe(
      'revoked',
    );
  });

  it('pairs the browser of a manager ("Dieses Gerät einrichten") and replaces the device the browser held', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const previous = await seedDevice(workspaceId, { name: 'Vorher' });
    const headers = { cookie: `better-auth.session_token=${manager.sessionToken}; cm-device=${previous.token}` };

    const result = await invokeHandler(devicesApi.pairBrowserHandler, { method: 'POST', query: { workspaceId }, body: { device: { name: 'Kasse' } }, headers });
    expectStatus(result, 200);
    expect(result.headers['Cache-Control']).toBe('no-store');
    const paired = dataOf<PairBrowserResult>(result);
    expect(paired).toMatchObject({ workspaceId, device: { name: 'Kasse', status: 'active', pairedBy: { id: manager.user.id } } });
    const token = deviceCookieOf(result)!.token;
    expect(dataOf<DeviceSessionDto>(await session(token)).device).toMatchObject({ id: paired.device.id, name: 'Kasse' });
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: previous.id } })).revokedAt).not.toBeNull();
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceDevice', entityId: paired.device.id, action: 'CREATE' } })).toMatchObject({
      userId: manager.user.id,
      deviceId: null,
    });

    // Stations of another bar are refused before anything is created.
    const before = await prisma.workspaceDevice.count();
    const foreign = await station(b.workspace.id, 'Fremd');
    const refused = await callAs(manager, devicesApi.pairBrowserHandler, {
      method: 'POST',
      query: { workspaceId },
      body: { device: { name: 'X', stationIds: [foreign.id] } },
    });
    expect(errorCodeOf(refused)).toBe('INVALID_REFERENCE');
    expect(await prisma.workspaceDevice.count()).toBe(before);
  });

  it('works for the instance master key (control plane support) without a user row', async () => {
    const { a } = await seedTenantPair();
    const query = { workspaceId: a.workspace.id };
    const device = await seedDevice(a.workspace.id);
    const created = await callAs('master', devicesApi.pairingCodesHandler, { method: 'POST', query, body: { device: { name: 'Support' } } });
    expectStatus(created, 200);
    expect(dataOf<PairingCodeCreated>(created).pairingCode.createdBy).toBeNull();
    expect(dataOf<RevokeResult>(await callAs('master', devicesApi.itemHandler, { method: 'DELETE', query: { ...query, deviceId: device.id } }))).toEqual({
      count: 1,
    });
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceDevice', entityId: device.id } })).toMatchObject({ userId: null, deviceId: null });
  });
});

// ---------------------------------------------------------------------------
// PIN lock of a device
// ---------------------------------------------------------------------------

describe('"Neu koppeln" (re-pairing a device)', () => {
  const repair = (caller: Caller, workspaceId: string, deviceId: string) =>
    callAs(caller, devicesApi.repairCodeHandler, { method: 'POST', query: { workspaceId, deviceId }, headers: { origin: 'https://bar.example' } });

  it('discards a PIN check that was using the previous browser credential', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const device = await seedDevice(workspaceId);
    const old = (await findActiveDevice(device.token))!;
    const profile = await seedProfile(workspaceId);
    const code = dataOf<PairingCodeCreated>(await repair(roleUser(a, 'MANAGER'), workspaceId, device.id));
    await pairedToken(code.code);
    expect(await attemptPin(old, profile.id, TEST_PIN)).toEqual({ kind: 'deviceUnavailable' });
    expect(await prisma.deviceOperatorSession.count({ where: { deviceId: device.id } })).toBe(0);
  });

  it('moves the device with its configuration to the new browser; the old one keeps working until then and loses access, streams included', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const terrace = await station(workspaceId, 'Terrasse');
    const old = await seedDevice(workspaceId, { name: 'Tablet Terrasse', stationIds: [terrace.id], baseAccess: 'ORDER' });
    const operator = await seedOperatorSession(old.id, (await seedProfile(workspaceId, { name: 'Anna' })).id);

    const created = await repair(manager, workspaceId, old.id);
    expectStatus(created, 200);
    expect(created.headers['Cache-Control']).toBe('no-store');
    const code = dataOf<PairingCodeCreated>(created);
    expect(code.pairingCode).toMatchObject({
      deviceId: old.id,
      maxUses: 1,
      template: { name: 'Tablet Terrasse', stationIds: [terrace.id], baseAccess: 'ORDER' },
    });
    // Until the code is used, the old browser works as before.
    expectStatus(await callAs({ deviceToken: old.token }, queueHandler, { method: 'GET', query }), 200);

    const stream = openStream(deviceCookie(old.token), workspaceId);
    try {
      await vi.waitFor(() => expect(stream.events('queue').length).toBe(1));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));
      const devicesBefore = await prisma.workspaceDevice.count({ where: { workspaceId } });
      const token = await pairedToken(code.code);

      // Same device, same configuration, new token: nothing is added.
      expect(await prisma.workspaceDevice.count({ where: { workspaceId } })).toBe(devicesBefore);
      const moved = await deviceOf(token);
      expect(moved).toMatchObject({ id: old.id, name: 'Tablet Terrasse', baseAccess: 'ORDER', revokedAt: null });
      expect(dataOf<DeviceSessionDto>(await session(token)).device.stationIds).toEqual([terrace.id]);
      expectStatus(await callAs({ deviceToken: token }, queueHandler, { method: 'GET', query }), 200);

      // The old browser: refused, its open stream ended, its operator signed out.
      expectStatus(await callAs({ deviceToken: old.token }, queueHandler, { method: 'GET', query }), 401);
      await vi.waitFor(() => expect(stream.state.ended).toBe(true), { timeout: 5000 });
      expect(stream.events('revoked')).toEqual([{ reason: 'DEVICE_REVOKED' }]);
      expect(await prisma.deviceOperatorSession.count({ where: { tokenHash: hashDeviceToken(operator), endedAt: null } })).toBe(0);
    } finally {
      await stream.close();
    }

    // Single use.
    expect((await pair(code.code)).json).toEqual(FAILED);
  });

  it('only the newest code of a device works; revoked devices and other bars are refused; the device limit is not touched', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId, { name: 'Tresen' });

    const first = dataOf<PairingCodeCreated>(await repair(manager, workspaceId, device.id));
    const second = dataOf<PairingCodeCreated>(await repair(manager, workspaceId, device.id));
    const open = dataOf<PairingCodeDto[]>(await callAs(manager, devicesApi.pairingCodesHandler, { method: 'GET', query: { workspaceId } }));
    expect(open.map((code) => code.id)).toEqual([second.pairingCode.id]);
    expect((await pair(first.code)).json).toEqual(FAILED);

    // A full plan does not stop re-pairing: no device is added.
    managed();
    await plan(workspaceId, { features: ['devices'], devices: 1 });
    expect((await deviceOf(await pairedToken(second.code))).id).toBe(device.id);

    expectStatus(await repair(manager, workspaceId, (await seedDevice(b.workspace.id)).id), 404);
    await prisma.workspaceDevice.update({ where: { id: device.id }, data: { revokedAt: new Date() } });
    expect(errorCodeOf(await repair(manager, workspaceId, device.id))).toBe('DEVICE_REVOKED');
    expectStatus(await repair(roleUser(a, 'USER'), workspaceId, device.id), 403);
  });

  it('a code of a device revoked after it was created fails like an unknown code', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const code = dataOf<PairingCodeCreated>(await repair(manager, workspaceId, device.id));
    await callAs(manager, devicesApi.itemHandler, { method: 'DELETE', query: { workspaceId, deviceId: device.id } });
    expect((await pair(code.code)).json).toEqual(FAILED);
  });

  it('only reactivates an expired device when the plan has a free slot', async () => {
    managed();
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    await plan(workspaceId, { features: ['devices'], devices: 1 });
    const active = await seedDevice(workspaceId);
    const expired = await seedDevice(workspaceId, { expiresAt: new Date(Date.now() - DAY) });
    const code = dataOf<PairingCodeCreated>(await repair(roleUser(a, 'MANAGER'), workspaceId, expired.id));

    const full = await pair(code.code);
    expectStatus(full, 402);
    expect(errorCodeOf(full)).toBe('PLAN_LIMIT_REACHED');
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: code.pairingCode.id } })).uses).toBe(0);

    await prisma.workspaceDevice.update({ where: { id: active.id }, data: { revokedAt: new Date() } });
    expect((await deviceOf(await pairedToken(code.code))).id).toBe(expired.id);
  });

  it('re-pairing the browser that already holds the device keeps it working', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const device = await seedDevice(workspaceId);
    const code = dataOf<PairingCodeCreated>(await repair(roleUser(a, 'MANAGER'), workspaceId, device.id));
    const token = await pairedToken(code.code, deviceCookie(device.token));
    expect(await deviceOf(token)).toMatchObject({ id: device.id, revokedAt: null });
  });
});

describe('lifting the PIN lock of a device', () => {
  const lockPinEntry = (deviceId: string) =>
    prisma.workspaceDevice.update({
      where: { id: deviceId },
      data: { failedPinAttempts: 20, pinFailureWindowStartAt: new Date(), pinLockedUntil: new Date(Date.now() + 10 * MINUTE) },
    });
  const picker = (token: string) => invokeHandler(deviceProfilesHandler, { method: 'GET', headers: deviceCookie(token) });
  const unlock = (caller: Caller, workspaceId: string, deviceId: string) =>
    callAs(caller, devicesApi.unlockHandler, { method: 'POST', query: { workspaceId, deviceId } });

  it('the list shows the lock; lifting it resets the count, is audited and unlocks the picker of the device at once', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);
    await lockPinEntry(device.id);
    const { pinLockedUntil } = await deviceOf(device.token);

    const listed = dataOf<DeviceDto[]>(await callAs(manager, devicesApi.collectionHandler, { method: 'GET', query: { workspaceId } }));
    expect(listed.find((entry) => entry.id === device.id)?.pinLockedUntil).toBe(pinLockedUntil!.toISOString());
    expect(dataOf<DeviceProfilesDto>(await picker(device.token)).deviceLockedForSeconds).toBeGreaterThan(9 * 60);

    const stream = openStream(deviceCookie(device.token), workspaceId);
    try {
      await vi.waitFor(() => expect(stream.events('queue').length).toBe(1));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));
      const result = await unlock(manager, workspaceId, device.id);
      expectStatus(result, 200);
      expect(dataOf<DeviceDto>(result)).toMatchObject({ id: device.id, status: 'active', pinLockedUntil: null });
      await vi.waitFor(() => expect(stream.events('operator')).toEqual([{ deviceId: device.id }]));
    } finally {
      await stream.close();
    }

    expect(await deviceOf(device.token)).toMatchObject({ failedPinAttempts: 0, pinFailureWindowStartAt: null, pinLockedUntil: null });
    expect(dataOf<DeviceProfilesDto>(await picker(device.token)).deviceLockedForSeconds).toBeNull();
    const signIn = await invokeHandler(deviceOperatorHandler, {
      method: 'POST',
      body: { profileId: anna.id, pin: TEST_PIN },
      headers: { ...SAME_ORIGIN, ...deviceCookie(device.token) },
    });
    expectStatus(signIn, 200);
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: 'WorkspaceDevice', entityId: device.id, userId: manager.user.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toMatchObject({ action: 'UPDATE', snapshot: { pinLockedUntil: null, failedPinAttempts: 0, reason: 'pin unlocked' } });
  });

  it('needs MANAGER or a key with DEVICES_UPDATE, never a device; other bars and revoked devices are refused', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const owner = roleUser(a, 'OWNER');
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    await lockPinEntry(device.id);
    const locked = async () => (await deviceOf(device.token)).pinLockedUntil !== null;

    expectStatus(await unlock(roleUser(a, 'USER'), workspaceId, device.id), 403);
    const reader = await seedApiKey(workspaceId, owner.user.id, ['DEVICES_READ']);
    expectStatus(await unlock({ apiKeyJwt: reader.jwt }, workspaceId, device.id), 403);
    expectStatus(await unlock({ deviceToken: device.token }, workspaceId, device.id), 401);
    expect(await locked()).toBe(true);
    const writer = await seedApiKey(workspaceId, owner.user.id, ['DEVICES_UPDATE']);
    expectStatus(await unlock({ apiKeyJwt: writer.jwt }, workspaceId, device.id), 200);
    expect(await locked()).toBe(false);

    // Wrong PINs counted below the lock are reset (and audited) as well; with nothing to reset nothing is written.
    await prisma.workspaceDevice.update({ where: { id: device.id }, data: { failedPinAttempts: 7, pinFailureWindowStartAt: new Date() } });
    expectStatus(await unlock(manager, workspaceId, device.id), 200);
    expect(await deviceOf(device.token)).toMatchObject({ failedPinAttempts: 0, pinFailureWindowStartAt: null });
    const entries = await prisma.auditLog.count({ where: { entityType: 'WorkspaceDevice', entityId: device.id } });
    expectStatus(await unlock(manager, workspaceId, device.id), 200);
    expect(await prisma.auditLog.count({ where: { entityType: 'WorkspaceDevice', entityId: device.id } })).toBe(entries);

    const foreign = await seedDevice(b.workspace.id);
    await lockPinEntry(foreign.id);
    expectStatus(await unlock(manager, workspaceId, foreign.id), 404);
    expect((await deviceOf(foreign.token)).pinLockedUntil).not.toBeNull();
    await prisma.workspaceDevice.update({ where: { id: device.id }, data: { revokedAt: new Date() } });
    expect(errorCodeOf(await unlock(manager, workspaceId, device.id))).toBe('DEVICE_REVOKED');
  });
});

// ---------------------------------------------------------------------------
// Plan rules
// ---------------------------------------------------------------------------

describe('plan rules for devices (ENTITLEMENTS_MODE=managed)', () => {
  beforeEach(() => {
    managed();
  });

  it('only enables pairing after a plan arrives and leaves open codes unused while the bar is restricted', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const code = await seedPairingCode(workspaceId);
    const device = await seedDevice(workspaceId);
    expect(dataOf<DeviceSessionDto>(await session(device.token)).plan.devicesIncluded).toBe(false);
    expect(errorCodeOf(await pair(code.code))).toBe('PLAN_FEATURE_MISSING');

    for (const [status, error] of [
      ['READ_ONLY', 'WORKSPACE_READ_ONLY'],
      ['SUSPENDED', 'WORKSPACE_SUSPENDED'],
    ] as const) {
      await plan(workspaceId, { features: ['devices'], devices: 2, status });
      const refused = await pair(code.code);
      expectStatus(refused, 402);
      expect(errorCodeOf(refused)).toBe(error);
      expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: code.id } })).uses).toBe(0);
    }

    await plan(workspaceId, { features: ['devices'], devices: 2 });
    expectStatus(await pair(code.code), 200);
  });

  it('only allocates the last slot once when a code and a manager browser pair concurrently', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    await plan(workspaceId, { features: ['devices'], devices: 1 });
    const code = await seedPairingCode(workspaceId);

    const [tablet, browser] = await Promise.all([
      pair(code.code),
      callAs(roleUser(a, 'MANAGER'), devicesApi.pairBrowserHandler, {
        method: 'POST',
        query: { workspaceId },
        headers: SAME_ORIGIN,
        body: { device: { name: 'Manager browser' } },
      }),
    ]);

    expect([tablet.status, browser.status].sort()).toEqual([200, 402]);
    expect(errorCodeOf(tablet.status === 402 ? tablet : browser)).toBe('PLAN_LIMIT_REACHED');
    expect(await prisma.workspaceDevice.count({ where: { workspaceId } })).toBe(1);
    expect((await prisma.devicePairingCode.findUniqueOrThrow({ where: { id: code.id } })).uses).toBe(tablet.status === 200 ? 1 : 0);
  });

  it('returns the bar logo before PIN sign-in and only enables branding when the plan requires it', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const image = '/images/Logo.svg';
    await prisma.workspace.update({ where: { id: workspaceId }, data: { image } });
    const { token } = await seedDevice(workspaceId, { baseAccess: 'LOCKED' });

    await plan(workspaceId, { features: ['devices'] });
    const branded = dataOf<DeviceSessionDto>(await session(token));
    expect(branded.device.access).toBe('locked');
    expect(branded.workspace.image).toBe(image);
    expect(branded.showPoweredBy).toBe(true);

    await plan(workspaceId, { features: ['devices', 'branding.remove'] });
    const unbranded = dataOf<DeviceSessionDto>(await session(token));
    expect(unbranded.workspace.image).toBe(image);
    expect(unbranded.showPoweredBy).toBeUndefined();
  });

  it('needs the devices feature: requests get 402, the device stays paired and knows why', async () => {
    const { a } = await seedTenantPair();
    const query = { workspaceId: a.workspace.id };
    const device = { deviceToken: (await seedDevice(a.workspace.id)).token };
    await plan(a.workspace.id, { features: ['devices'] });
    expectStatus(await callAs(device, queueHandler, { method: 'GET', query }), 200);

    await plan(a.workspace.id, { features: [] });
    const refused = await callAs(device, queueHandler, { method: 'GET', query });
    expectStatus(refused, 402);
    expect(errorCodeOf(refused)).toBe('PLAN_FEATURE_MISSING');
    expect(dataOf<DeviceSessionDto>(await session(device.deviceToken)).plan).toEqual({ status: 'ACTIVE', devicesIncluded: false });
  });

  it('keeps existing devices working over the limit after a downgrade; new codes are refused', async () => {
    const { a } = await seedTenantPair();
    const query = { workspaceId: a.workspace.id };
    await plan(a.workspace.id, { features: ['devices'], devices: 5 });
    const tokens = [];
    for (let index = 0; index < 3; index++) tokens.push((await seedDevice(a.workspace.id)).token);

    await plan(a.workspace.id, { features: ['devices'], devices: 1 });
    for (const token of tokens) expectStatus(await callAs({ deviceToken: token }, queueHandler, { method: 'GET', query }), 200);
    const refused = await callAs(roleUser(a, 'MANAGER'), devicesApi.pairingCodesHandler, { method: 'POST', query, body: { device: { name: 'Neu' } } });
    expectStatus(refused, 402);
    expect(errorCodeOf(refused)).toBe('PLAN_LIMIT_REACHED');
  });

  it('applies READ_ONLY and SUSPENDED to devices, also to their open streams', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const { cocktail } = await seedContent(workspaceId);
    const device = await seedDevice(workspaceId);
    const asDevice = { deviceToken: device.token };

    await plan(workspaceId, { features: ['devices'], status: 'READ_ONLY' });
    expectStatus(await callAs(asDevice, queueHandler, { method: 'GET', query }), 200);
    expect(errorCodeOf(await callAs(asDevice, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } }))).toBe('WORKSPACE_READ_ONLY');

    getWorkspaceEventHub().configure({ recheckMs: 100 });
    const stream = openStream(deviceCookie(device.token), workspaceId);
    try {
      await vi.waitFor(() => expect(stream.events('queue')).toHaveLength(1));
      await plan(workspaceId, { features: ['devices'], status: 'SUSPENDED' });
      await stream.done;
      expect(stream.events('revoked')).toEqual([{ reason: 'WORKSPACE_SUSPENDED' }]);
    } finally {
      await stream.close();
    }
    expect(errorCodeOf(await callAs(asDevice, queueHandler, { method: 'GET', query }))).toBe('WORKSPACE_SUSPENDED');
    // The status view stays open, and the device shows the state.
    expectStatus(await callAs(asDevice, entitlementHandler, { method: 'GET', query }), 200);
    expect(dataOf<DeviceSessionDto>(await session(device.token)).plan.status).toBe('SUSPENDED');
  });
});

// ---------------------------------------------------------------------------
// Unchanged without devices
// ---------------------------------------------------------------------------

describe('bars without devices and profiles', () => {
  it('answer as before: no new fields, and no query reads the device or profile tables', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const user = roleUser(a, 'USER');
    const manager = roleUser(a, 'MANAGER');
    const { cocktail } = await seedContent(workspaceId);

    const sql: string[] = [];
    const originalQuery = pg.Client.prototype.query;
    const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (this: pg.Client, ...args: unknown[]) {
      const config = args[0] as string | { text?: string } | undefined;
      sql.push(typeof config === 'string' ? config : (config?.text ?? ''));
      return (originalQuery as (...values: unknown[]) => unknown).apply(this, args);
    } as never);
    let queue: HandlerResult, logs: HandlerResult, audit: HandlerResult, booked: HandlerResult, settings: HandlerResult, card: HandlerResult;
    let noTarget: HandlerResult;
    try {
      const created = await callAs(manager, cardsHandler, {
        method: 'POST',
        query,
        body: { name: 'Abend', groups: [{ name: 'Klassiker', items: [{ cocktailId: cocktail.id }] }] },
      });
      card = await callAs(user, cardHandler, { method: 'GET', query: { ...query, cardId: dataOf<CardDto>(created).id } });
      expectStatus(await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, notes: 'ohne Eis' } }), 200);
      // A client that names no target ("Für") explicitly gets the same answer.
      noTarget = await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, stationId: null, targetDeviceId: null } });
      expectStatus(noTarget, 200);
      queue = await callAs(user, queueHandler, { method: 'GET', query });
      const [entry] = dataOf<QueueItemDto[]>(queue);
      expectStatus(await callAs(user, queueItemHandler, { method: 'PUT', query: { ...query, queueItemId: entry!.id }, body: { inProgress: true } }), 200);
      booked = await callAs(user, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, queueItemId: entry!.id } });
      logs = await callAs(manager, logsCollectionHandler, { method: 'GET', query });
      // An audited write, so the audit list has entries.
      expectStatus(await callAs(manager, stationsHandler, { method: 'POST', query, body: { name: 'Bar' } }), 200);
      audit = await callAs(manager, auditLogsHandler, { method: 'GET', query });
      expectStatus(await callAs(manager, settingsHandler, { method: 'PUT', query, body: { setting: 'timezone', value: 'Europe/Berlin' } }), 200);
      settings = await callAs(user, settingsHandler, { method: 'GET', query });
    } finally {
      spy.mockRestore();
    }

    expect(sql.length).toBeGreaterThan(10);
    expect(
      sql.filter((text) =>
        /"(WorkspaceDevice|WorkspaceDeviceStation|DevicePairingCode|DevicePairingFailure|WorkspaceProfile|WorkspaceProfileStation|DeviceOperatorSession)"/.test(
          text,
        ),
      ),
    ).toEqual([]);
    // The device defaults of the bar appear only once they are set.
    expect(dataOf(settings)).toEqual({ timezone: 'Europe/Berlin' });
    // The keys of the DTOs before stage D3 (no `stationId`, no `targetDevice`), for every entry and every answer.
    const queueItemKeys = ['id', 'cocktail', 'notes', 'inProgress', 'createdAt', 'origin', 'inProgressBy', 'inProgressAt'];
    expect(dataOf<QueueItemDto[]>(queue)).toHaveLength(2);
    for (const entry of [...dataOf<QueueItemDto[]>(queue), ...dataOf<QueueItemDto[]>(noTarget)]) expect(Object.keys(entry)).toEqual(queueItemKeys);
    expect(Object.keys(dataOf<CocktailStatisticItemDto>(booked))).toEqual(['id', 'date', 'actionSource', 'cocktail', 'cocktailCard', 'user']);
    // Card groups name stations only when they have some (stage D2).
    expect(Object.keys(dataOf<CardDto>(card).groups[0]!)).toEqual(['id', 'name', 'groupNumber', 'groupPrice', 'items']);
    expect(Object.keys(dataOf<CocktailStatisticItemDto[]>(logs)[0]!)).toEqual(['id', 'date', 'actionSource', 'cocktail', 'cocktailCard', 'user']);
    expect(dataOf<AuditLogDto[]>(audit).length).toBeGreaterThan(0);
    for (const entry of dataOf<AuditLogDto[]>(audit)) {
      expect(Object.keys(entry)).toEqual(['id', 'entityType', 'entityId', 'action', 'createdAt', 'user', 'changes', 'snapshot', 'exportData']);
    }
  });
});
