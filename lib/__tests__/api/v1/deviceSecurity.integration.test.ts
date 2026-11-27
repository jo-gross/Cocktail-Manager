/**
 * Regression tests of the security review of bar devices (reviewers A and B, docs/DEVICES.md):
 * - person streams end when their session is signed out, revoked or expired, or the bar is suspended;
 * - stream limits per principal across workspaces and per process, answered so the client polls;
 * - operator sessions: no ended session survives switching the attribution off, and the sweep deletes sessions that
 *   ran past the lock time of their device;
 * - devices never receive user ids (queue, stream, targets, answers of their writes);
 * - the failure count of a profile is exact under parallel attempts from several devices;
 * - one client cannot use up the instance's pairing budget with a burst;
 * - device writes are same-origin only;
 * - the PIN rules: MANAGER members need 6 digits (also after a promotion).
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../../../prisma/prisma';
import { addHandler, collectionHandler as queueHandler, itemHandler as queueItemHandler, targetsHandler } from '@lib/api/v1/queue';
import { instanceWorkspaceHandler } from '@lib/api/v1/entitlements';
import { settingsHandler } from '@lib/api/v1/workspace';
import * as profilesApi from '@lib/api/v1/profiles';
import { devicePairHandler, resetPairingLimiter } from '@lib/devices/handlers';
import { deviceOperatorHandler } from '@lib/devices/operatorHandlers';
import { pruneOperatorSessions, resetOperatorRetentionForTests } from '@lib/devices/operatorRetention';
import {
  DEFAULT_HEARTBEAT_MS,
  DEFAULT_MAX_STREAMS,
  DEFAULT_MAX_STREAMS_PER_PRINCIPAL,
  DEFAULT_MAX_STREAMS_PER_PRINCIPAL_TOTAL,
  DEFAULT_RECHECK_MS,
} from '@lib/events/hub';
import { getWorkspaceEventHub } from '@lib/events/stream';
import { PAIRING_FAILURES_PER_IP } from '@lib/devices/handlers';
import type { SnapshotWire } from '@lib/entitlements/snapshot';
import type { OwnProfileDto } from '@lib/schemas/profiles';
import type { QueueItemDto } from '@lib/schemas/queue';
import { sessionCookie } from '@test/helpers/authFixtures';
import { deviceCookie, seedDevice, seedPairingCode } from '@test/helpers/devices';
import { MANAGER_TEST_PIN, operatorCookieOf, seedOperatorSession, seedProfile, TEST_PIN } from '@test/helpers/profiles';
import { UNLIMITED, snapshotWire } from '@test/helpers/entitlements';
import { openStream } from '@test/helpers/eventStream';
import { seedContent } from '@test/helpers/fixtures/g3';
import { seedWorkspace } from '@test/helpers/dbFixtures';
import { createMockRequest, createMockResponse, invokeHandler } from '@test/helpers/invokeHandler';
import { callAs, dataOf, errorCodeOf, roleUser, seedTenantPair } from '@test/helpers/scenario';
import { STATION_COLORS } from '@lib/stations/palette';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SAME_ORIGIN = { host: 'bar.test', origin: 'http://bar.test', 'sec-fetch-site': 'same-origin' };
const MINUTE = 60 * 1000;

const signIn = (deviceToken: string, profileId: string, pin: string) =>
  invokeHandler(deviceOperatorHandler, { method: 'POST', body: { profileId, pin }, headers: { ...SAME_ORIGIN, ...deviceCookie(deviceToken) } });
const lock = (deviceToken: string, operatorToken: string) =>
  invokeHandler(deviceOperatorHandler, {
    method: 'DELETE',
    headers: { ...SAME_ORIGIN, cookie: `${deviceCookie(deviceToken).cookie}; cm-operator=${operatorToken}` },
  });
const setSetting = (admin: Parameters<typeof callAs>[0], workspaceId: string, setting: string, value: string) =>
  callAs(admin, settingsHandler, { method: 'PUT', query: { workspaceId }, body: { setting, value } });

async function plan(workspaceId: string, status: SnapshotWire['status']) {
  const current = await prisma.workspaceEntitlement.findUnique({ where: { workspaceId } });
  const snapshot = snapshotWire({ planKey: 'test_plan', features: ['devices'], status, limits: UNLIMITED, version: (current?.version ?? 0) + 1 });
  const result = await callAs('master', instanceWorkspaceHandler, {
    method: 'PUT',
    query: { id: workspaceId },
    body: snapshot,
    headers: { 'x-cm-actor': 'admin@control-plane.test', 'x-cm-reason': 'test', 'idempotency-key': randomUUID() },
  });
  expect(result.status, JSON.stringify(result.json)).toBe(200);
}

async function pairFrom(ip: string, code: string) {
  const req = createMockRequest({ method: 'POST', headers: SAME_ORIGIN, body: { code } });
  (req as unknown as { socket: unknown }).socket = { remoteAddress: ip };
  const res = createMockResponse();
  await devicePairHandler(req, res);
  return res._result;
}

afterEach(() => {
  vi.unstubAllEnvs();
  getWorkspaceEventHub().configure({
    maxStreamsPerPrincipal: DEFAULT_MAX_STREAMS_PER_PRINCIPAL,
    maxStreamsPerPrincipalTotal: DEFAULT_MAX_STREAMS_PER_PRINCIPAL_TOTAL,
    maxStreams: DEFAULT_MAX_STREAMS,
    heartbeatMs: DEFAULT_HEARTBEAT_MS,
    recheckMs: DEFAULT_RECHECK_MS,
  });
});

describe('person streams re-check the session and the plan (B-F1)', () => {
  async function openPersonStream() {
    const { a } = await seedTenantPair();
    getWorkspaceEventHub().configure({ recheckMs: 100 });
    const user = roleUser(a, 'USER');
    const stream = openStream(sessionCookie(user.sessionToken), a.workspace.id);
    await vi.waitFor(() => expect(stream.events('queue')).toHaveLength(1));
    return { a, user, stream };
  }

  it('ends with SESSION_REVOKED once the session is signed out or revoked', async () => {
    const { user, stream } = await openPersonStream();
    try {
      await sleep(250);
      expect(stream.state.ended).toBe(false);
      await prisma.session.deleteMany({ where: { userId: user.user.id } });
      await vi.waitFor(() => expect(stream.state.ended).toBe(true), { timeout: 2000 });
      expect(stream.events('revoked')).toEqual([{ reason: 'SESSION_REVOKED' }]);
    } finally {
      await stream.close();
    }
  });

  it('ends with SESSION_EXPIRED once the session expired', async () => {
    const { user, stream } = await openPersonStream();
    try {
      await prisma.session.updateMany({ where: { userId: user.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await vi.waitFor(() => expect(stream.state.ended).toBe(true), { timeout: 2000 });
      expect(stream.events('revoked')).toEqual([{ reason: 'SESSION_EXPIRED' }]);
    } finally {
      await stream.close();
    }
  });

  it('ends with WORKSPACE_SUSPENDED while the bar is suspended; READ_ONLY keeps reads and the stream', async () => {
    vi.stubEnv('ENTITLEMENTS_MODE', 'managed');
    const { a, stream } = await openPersonStream();
    try {
      await plan(a.workspace.id, 'READ_ONLY');
      await sleep(400);
      expect(stream.state.ended).toBe(false);
      await plan(a.workspace.id, 'SUSPENDED');
      await vi.waitFor(() => expect(stream.state.ended).toBe(true), { timeout: 2000 });
      expect(stream.events('revoked')).toEqual([{ reason: 'WORKSPACE_SUSPENDED' }]);
    } finally {
      await stream.close();
    }
  });
});

describe('stream limits (B-F2)', () => {
  it('refuses more streams of one user across workspaces with 429 TOO_MANY_STREAMS and Retry-After', async () => {
    const { a } = await seedTenantPair();
    const user = roleUser(a, 'USER');
    const workspaceIds = [a.workspace.id];
    for (let index = 0; index < 3; index++) {
      const own = await seedWorkspace({ name: `Own ${index}`, users: [] });
      await prisma.workspaceUser.create({ data: { workspaceId: own.workspace.id, userId: user.user.id, role: 'OWNER' } });
      workspaceIds.push(own.workspace.id);
    }
    getWorkspaceEventHub().configure({ maxStreamsPerPrincipalTotal: 6 });
    const streams = workspaceIds.flatMap((workspaceId) => [0, 1].map(() => openStream(sessionCookie(user.sessionToken), workspaceId)));
    try {
      await vi.waitFor(() => expect(streams.every((stream) => stream.state.ended || stream.events('queue').length === 1)).toBe(true));
      const statuses = streams.map((stream) => stream.state.status);
      expect(statuses.filter((status) => status === 200)).toHaveLength(6);
      const refused = streams.filter((stream) => stream.state.status === 429);
      expect(refused).toHaveLength(2);
      expect(refused[0]!.state.json).toMatchObject({ error: { code: 'TOO_MANY_STREAMS' } });
      expect(refused[0]!.state.headers['retry-after']).toBe('60');
      // Another user is not affected.
      const other = openStream(sessionCookie(roleUser(a, 'MANAGER').sessionToken), a.workspace.id);
      streams.push(other);
      await vi.waitFor(() => expect(other.events('queue')).toHaveLength(1));
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
  });

  it('refuses streams beyond the process limit with 503 STREAM_CAPACITY_REACHED and Retry-After', async () => {
    const { a } = await seedTenantPair();
    getWorkspaceEventHub().configure({ maxStreams: 2 });
    const streams = (['USER', 'MANAGER', 'ADMIN'] as const).map((role) => openStream(sessionCookie(roleUser(a, role).sessionToken), a.workspace.id));
    try {
      await vi.waitFor(() => expect(streams.every((stream) => stream.state.ended || stream.events('queue').length === 1)).toBe(true));
      expect(streams.map((stream) => stream.state.status).sort()).toEqual([200, 200, 503]);
      const refused = streams.find((stream) => stream.state.status === 503)!;
      expect(refused.state.json).toMatchObject({ error: { code: 'STREAM_CAPACITY_REACHED' } });
      expect(refused.state.headers['retry-after']).toBe('60');
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
  });
});

describe('operator sessions without attribution (B-F3)', () => {
  beforeEach(() => resetPairingLimiter());

  it('a lock racing "Personen zuordnen" switching off leaves no ended session (15 rounds)', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const admin = roleUser(a, 'ADMIN');
    const devices = await Promise.all([1, 2, 3, 4].map((n) => seedDevice(workspaceId, { name: `T${n}` })));
    const profiles = await Promise.all([1, 2, 3, 4].map((n) => seedProfile(workspaceId, { name: `P${n}` })));
    let leftEnded = 0;
    let leftLastUsed = 0;
    for (let round = 0; round < 15; round++) {
      expect((await setSetting(admin, workspaceId, 'attributeProfiles', 'true')).status).toBe(200);
      const tokens = [];
      for (let i = 0; i < 2; i++) tokens.push(operatorCookieOf(await signIn(devices[i]!.token, profiles[i]!.id, TEST_PIN))!.token);
      const results = await Promise.all([
        setSetting(admin, workspaceId, 'attributeProfiles', 'false'),
        lock(devices[0]!.token, tokens[0]!),
        lock(devices[1]!.token, tokens[1]!),
        signIn(devices[2]!.token, profiles[2]!.id, TEST_PIN),
        signIn(devices[3]!.token, profiles[3]!.id, TEST_PIN),
      ]);
      expect(results.map((result) => result.status)).toEqual([200, 200, 200, 200, 200]);
      leftEnded += await prisma.deviceOperatorSession.count({ where: { endedAt: { not: null } } });
      leftLastUsed += await prisma.workspaceProfile.count({ where: { workspaceId, lastUsedAt: { not: null } } });
      await prisma.deviceOperatorSession.deleteMany({});
      await prisma.workspaceProfile.updateMany({ data: { lastUsedAt: null } });
    }
    console.info('[B-F3 race] ended sessions left:', leftEnded, '| last sign-ins left (the sweep clears them):', leftLastUsed);
    expect(leftEnded).toBe(0);
  });

  it("the sweep deletes sessions over the lock time of their device (its own, else the bar's), and nothing too early", async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    await setSetting(roleUser(a, 'ADMIN'), workspaceId, 'deviceAutoLockSeconds', '120');
    const anna = await seedProfile(workspaceId);
    const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);
    const short = await seedDevice(workspaceId, { name: 'Kurz', autoLockSeconds: 60 });
    const long = await seedDevice(workspaceId, { name: 'Lang', autoLockSeconds: 3600 });
    const barDefault = await seedDevice(workspaceId, { name: 'Standard' });
    const barDefaultFresh = await seedDevice(workspaceId, { name: 'Standard frisch' });
    await seedOperatorSession(short.id, anna.id, { startedAt: ago(40), lastActivityAt: ago(10) });
    await seedOperatorSession(long.id, anna.id, { startedAt: ago(40), lastActivityAt: ago(10) });
    await seedOperatorSession(barDefault.id, anna.id, { startedAt: ago(40), lastActivityAt: ago(3) });
    await seedOperatorSession(barDefaultFresh.id, anna.id, { startedAt: ago(40), lastActivityAt: ago(1) });

    expect(await pruneOperatorSessions(new Date())).toBe(2);
    const left = await prisma.deviceOperatorSession.findMany({ select: { deviceId: true } });
    expect(left.map((session) => session.deviceId).sort()).toEqual([long.id, barDefaultFresh.id].sort());
  });

  it('changes nothing while the bar attributes profiles', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    await setSetting(roleUser(a, 'ADMIN'), workspaceId, 'attributeProfiles', 'true');
    const anna = await seedProfile(workspaceId);
    const device = await seedDevice(workspaceId, { autoLockSeconds: 60 });
    await seedOperatorSession(device.id, anna.id, { startedAt: new Date(Date.now() - 40 * MINUTE), lastActivityAt: new Date(Date.now() - 10 * MINUTE) });
    await seedOperatorSession(device.id, anna.id, { startedAt: new Date(Date.now() - 2 * 24 * 60 * MINUTE), endedAt: new Date(), endReason: 'LOCK' });
    await prisma.workspaceProfile.update({ where: { id: anna.id }, data: { lastUsedAt: new Date() } });
    expect(await pruneOperatorSessions(new Date())).toBe(0);
    expect(await prisma.deviceOperatorSession.count()).toBe(2);
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: anna.id } })).lastUsedAt).not.toBeNull();
  });

  it('runs from the re-check of open event streams, without any sign-in', async () => {
    const { a } = await seedTenantPair();
    const anna = await seedProfile(a.workspace.id);
    const device = await seedDevice(a.workspace.id, { autoLockSeconds: 60 });
    await seedOperatorSession(device.id, anna.id, { startedAt: new Date(Date.now() - 40 * MINUTE), lastActivityAt: new Date(Date.now() - 10 * MINUTE) });
    resetOperatorRetentionForTests();
    getWorkspaceEventHub().configure({ recheckMs: 100 });
    const stream = openStream(sessionCookie(roleUser(a, 'USER').sessionToken), a.workspace.id);
    try {
      await vi.waitFor(() => expect(stream.events('queue')).toHaveLength(1));
      await vi.waitFor(async () => expect(await prisma.deviceOperatorSession.count()).toBe(0), { timeout: 3000 });
    } finally {
      await stream.close();
    }
  });
});

describe('devices never receive user ids (B-F5, A-F5)', () => {
  it('neither in the queue, its stream, the targets nor the answers of their writes; persons keep them', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const { cocktail } = await seedContent(workspaceId);
    const member = roleUser(a, 'USER');
    const manager = roleUser(a, 'MANAGER');
    const [queued] = dataOf<QueueItemDto[]>(await callAs(member, addHandler, { method: 'POST', query: { workspaceId }, body: { cocktailId: cocktail.id } }));
    await callAs(manager, queueItemHandler, { method: 'PUT', query: { workspaceId, queueItemId: queued!.id }, body: { inProgress: true } });
    const viewer = await seedDevice(workspaceId, { baseAccess: 'VIEW', name: 'Ansicht' });
    const bar = await seedDevice(workspaceId, { baseAccess: 'BAR', name: 'Tresen' });
    const memberIds = [member.user.id, manager.user.id, roleUser(a, 'ADMIN').user.id];
    const expectNoMemberId = (text: string) => {
      for (const id of memberIds) expect(text).not.toContain(id);
    };

    // Persons are unchanged.
    const asPerson = await callAs(member, queueHandler, { method: 'GET', query: { workspaceId } });
    const personItem = dataOf<QueueItemDto[]>(asPerson)[0]!;
    expect(personItem.origin).toMatchObject({ kind: 'user', id: member.user.id });
    expect(personItem.inProgressBy).toMatchObject({ kind: 'user', id: manager.user.id });

    // GET queue of a device: opaque keys, the same names and colours, an ETag of its own.
    const asDevice = await callAs({ deviceToken: viewer.token }, queueHandler, { method: 'GET', query: { workspaceId } });
    expectNoMemberId(JSON.stringify(asDevice.json));
    const deviceItem = dataOf<QueueItemDto[]>(asDevice)[0]!;
    expect(deviceItem.origin).toMatchObject({ kind: 'user', id: expect.stringMatching(/^m_/), name: personItem.origin!.name, color: personItem.origin!.color });
    expect(asDevice.headers['ETag']).toBe(String(asPerson.headers['ETag']).replace(/"$/, '-d"'));
    const notModified = await callAs({ deviceToken: viewer.token }, queueHandler, {
      method: 'GET',
      query: { workspaceId },
      headers: { 'if-none-match': String(asDevice.headers['ETag']) },
    });
    expect(notModified.status).toBe(304);
    // The person's ETag does not revalidate the device view.
    const personEtag = await callAs({ deviceToken: viewer.token }, queueHandler, {
      method: 'GET',
      query: { workspaceId },
      headers: { 'if-none-match': String(asPerson.headers['ETag']) },
    });
    expect(personEtag.status).toBe(200);

    // The answers of the device's own writes, and the targets.
    const worked = await callAs({ deviceToken: bar.token }, queueItemHandler, {
      method: 'PUT',
      query: { workspaceId, queueItemId: queued!.id },
      body: { inProgress: false },
    });
    expect(worked.status).toBe(200);
    expectNoMemberId(JSON.stringify(worked.json));
    expect(dataOf<QueueItemDto>(worked).origin!.id).toBe(deviceItem.origin!.id);
    const added = await callAs({ deviceToken: bar.token }, addHandler, { method: 'POST', query: { workspaceId }, body: { cocktailId: cocktail.id } });
    expect(added.status).toBe(200);
    expectNoMemberId(JSON.stringify(added.json));
    const targets = await callAs({ deviceToken: bar.token }, targetsHandler, { method: 'GET', query: { workspaceId } });
    expect(targets.status).toBe(200);
    expectNoMemberId(JSON.stringify(targets.json));

    // The stream: the device gets the opaque view, a person stream of the same change the ids.
    const deviceStream = openStream(deviceCookie(viewer.token), workspaceId);
    const personStream = openStream(sessionCookie(member.sessionToken), workspaceId);
    try {
      await vi.waitFor(() => expect(deviceStream.events('queue')).toHaveLength(1));
      await vi.waitFor(() => expect(personStream.events('queue')).toHaveLength(1));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));
      await callAs(member, addHandler, { method: 'POST', query: { workspaceId }, body: { cocktailId: cocktail.id, notes: 'live' } });
      await vi.waitFor(() => expect(deviceStream.events('queue')).toHaveLength(2));
      await vi.waitFor(() => expect(personStream.events('queue')).toHaveLength(2));
      expectNoMemberId(deviceStream.chunks.join(''));
      expect(personStream.chunks.join('')).toContain(member.user.id);
      expect(deviceStream.events('queue')[1].etag).toMatch(/-d"$/);
    } finally {
      await deviceStream.close();
      await personStream.close();
    }
  });
});

describe('PIN attempts from several devices (A-F2)', () => {
  it('compare at most 5 guesses on a profile before it locks, also when 5 tablets guess in parallel', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'USER' }] });
    const workspaceId = seeded.workspace.id;
    const profile = await seedProfile(workspaceId, { pin: '73519' });
    const devices = await Promise.all(Array.from({ length: 5 }, (_, i) => seedDevice(workspaceId, { name: `Tablet ${i}` })));
    let guess = 1000;
    const results = [];
    for (let round = 0; round < 3; round++) results.push(...(await Promise.all(devices.map((device) => signIn(device.token, profile.id, String(guess++))))));
    // 400: compared and wrong; the one 429 that starts the lock compared as well, every later one did not.
    const wrong = results.filter((result) => result.status === 400).length;
    const locked = results.filter((result) => errorCodeOf(result) === 'PROFILE_LOCKED').length;
    const row = await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: profile.id } });
    console.info('[A-F2] 15 parallel guesses from 5 tablets: compared before the lock:', wrong + 1, '| failedAttempts:', row.failedAttempts);
    expect(wrong).toBe(4);
    expect(locked).toBe(11);
    expect(row.failedAttempts).toBe(5);
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('pairing budget per client (A-F3)', () => {
  beforeEach(() => resetPairingLimiter());

  it('a burst of 1100 wrong codes from one IP records at most 20 failures; a valid code from another IP still pairs', async () => {
    const results = await Promise.all(Array.from({ length: 1100 }, (_, i) => pairFrom('203.0.113.7', `ZZZZ${String(i).padStart(4, '0')}`)));
    const recorded = await prisma.devicePairingFailure.count();
    const byStatus: Record<number, number> = {};
    for (const result of results) byStatus[result.status] = (byStatus[result.status] ?? 0) + 1;
    console.info('[A-F3] burst statuses:', JSON.stringify(byStatus), '| failures recorded:', recorded);
    expect(recorded).toBeLessThanOrEqual(PAIRING_FAILURES_PER_IP);
    // Then one after another: exactly the allowance.
    for (let i = 0; i < 2 * PAIRING_FAILURES_PER_IP; i++) await pairFrom('203.0.113.7', `YYYY${String(i).padStart(4, '0')}`);
    expect(await prisma.devicePairingFailure.count()).toBe(PAIRING_FAILURES_PER_IP);

    const { workspace } = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const { code } = await seedPairingCode(workspace.id);
    expect((await pairFrom('198.51.100.9', code)).status).toBe(200);
  });

  it('counts IPv6 clients by their /64, and a successful pairing uses no allowance', async () => {
    for (let i = 1; i <= PAIRING_FAILURES_PER_IP; i++) expect((await pairFrom(`2001:db8:1:2::${i.toString(16)}`, 'ZZZZZZZZ')).status).toBe(400);
    const sameNetwork = await pairFrom('2001:db8:1:2:ffff::1', 'ZZZZZZZZ');
    expect(sameNetwork.status).toBe(429);
    expect(errorCodeOf(sameNetwork)).toBe('TOO_MANY_ATTEMPTS');
    expect((await pairFrom('2001:db8:1:3::1', 'ZZZZZZZZ')).status).toBe(400);

    const { workspace } = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const { code } = await seedPairingCode(workspace.id, { maxUses: 30, expiresAt: new Date(Date.now() + 60 * MINUTE) });
    for (let i = 0; i < PAIRING_FAILURES_PER_IP + 5; i++) expect((await pairFrom('2001:db8:9:9::1', code)).status).toBe(200);
    expect((await pairFrom('2001:db8:9:9::1', 'ZZZZZZZZ')).status).toBe(400);
  });
});

describe('device writes are same-origin only (A-F4)', () => {
  it('refuses a cross-site POST queue/add with the device cookie; same-origin and non-browser requests work', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const { cocktail } = await seedContent(workspaceId);
    const device = await seedDevice(workspaceId);
    const body = { cocktailId: cocktail.id, amount: '3' };
    for (const crossSite of [
      { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example', host: 'bar.test' },
      { 'sec-fetch-site': 'same-site', origin: 'https://evil.bar.test', host: 'bar.test' },
      { origin: 'https://evil.example', host: 'bar.test' },
    ]) {
      const refused = await invokeHandler(addHandler, {
        method: 'POST',
        query: { workspaceId },
        headers: { ...crossSite, ...deviceCookie(device.token) },
        body,
      });
      expect(refused.status, JSON.stringify(crossSite)).toBe(403);
      expect(errorCodeOf(refused)).toBe('FORBIDDEN');
    }
    expect(await prisma.cocktailQueue.count({ where: { workspaceId } })).toBe(0);
    // Reads stay possible from anywhere the cookie goes (SameSite=Lax decides that).
    expect(
      (await invokeHandler(queueHandler, { method: 'GET', query: { workspaceId }, headers: { 'sec-fetch-site': 'cross-site', ...deviceCookie(device.token) } }))
        .status,
    ).toBe(200);
    const sameOrigin = await invokeHandler(addHandler, {
      method: 'POST',
      query: { workspaceId },
      headers: { ...SAME_ORIGIN, ...deviceCookie(device.token) },
      body: { cocktailId: cocktail.id },
    });
    expect(sameOrigin.status).toBe(200);
    const noBrowser = await callAs({ deviceToken: device.token }, addHandler, { method: 'POST', query: { workspaceId }, body: { cocktailId: cocktail.id } });
    expect(noBrowser.status).toBe(200);
  });
});

describe('PIN rules of MANAGER members (A-F1)', () => {
  it('need 6 digits for their own PIN; staff and USER members keep the bar minimum', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const put = (caller: Parameters<typeof callAs>[0], pin: string) =>
      callAs(caller, profilesApi.ownProfileHandler, { method: 'PUT', query: { workspaceId }, body: { displayName: 'Ich', color: STATION_COLORS.blue, pin } });
    const manager = roleUser(a, 'MANAGER');
    const user = roleUser(a, 'USER');
    expect(dataOf<OwnProfileDto>(await callAs(manager, profilesApi.ownProfileHandler, { method: 'GET', query: { workspaceId } })).minPinLength).toBe(6);
    expect(dataOf<OwnProfileDto>(await callAs(user, profilesApi.ownProfileHandler, { method: 'GET', query: { workspaceId } })).minPinLength).toBe(4);
    const short = await put(manager, '25802');
    expect(short.status).toBe(400);
    expect(errorCodeOf(short)).toBe('PIN_TOO_SHORT');
    expect((await put(manager, '258025')).status).toBe(200);
    expect((await put(user, '2580')).status).toBe(200);
    expect((await put(roleUser(a, 'ADMIN'), '2580')).status).toBe(400);
  });

  it('a member promoted to MANAGER after setting a 4-digit PIN must set a new one before signing in on a device', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const user = roleUser(a, 'USER');
    const device = await seedDevice(workspaceId);
    const query = { workspaceId };
    const saved = await callAs(user, profilesApi.ownProfileHandler, {
      method: 'PUT',
      query,
      body: { displayName: 'Uli', color: STATION_COLORS.blue, pin: '2580' },
    });
    const profileId = dataOf<OwnProfileDto>(saved).profile!.id;
    const first = await signIn(device.token, profileId, '2580');
    expect(first.status).toBe(200);
    await lock(device.token, operatorCookieOf(first)!.token);

    await prisma.workspaceUser.update({ where: { workspaceId_userId: { workspaceId, userId: user.user.id } }, data: { role: 'MANAGER' } });
    const devicesBefore = await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } });
    // Right or wrong PIN: the same answer, nothing is compared or counted.
    for (const pin of ['2580', '9999']) {
      const refused = await signIn(device.token, profileId, pin);
      expect(refused.status).toBe(403);
      expect(refused.json).toMatchObject({ error: { code: 'PIN_UPDATE_REQUIRED', issues: { minPinLength: 6 } } });
    }
    expect(await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: profileId } })).toMatchObject({ failedAttempts: 0, lockedUntil: null });
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).failedPinAttempts).toBe(devicesBefore.failedPinAttempts);
    const own = dataOf<OwnProfileDto>(await callAs(user, profilesApi.ownProfileHandler, { method: 'GET', query }));
    expect(own).toMatchObject({ minPinLength: 6, profile: { pinUpdateRequired: true } });

    const renewed = await callAs(user, profilesApi.ownProfileHandler, {
      method: 'PUT',
      query,
      body: { displayName: 'Uli', color: STATION_COLORS.blue, pin: '258025' },
    });
    expect(dataOf<OwnProfileDto>(renewed).profile).toMatchObject({ pinUpdateRequired: false });
    expect((await signIn(device.token, profileId, '258025')).status).toBe(200);
  });

  it('a MANAGER member whose PIN was set before its length was noted must set a new one', async () => {
    const { a } = await seedTenantPair();
    const device = await seedDevice(a.workspace.id);
    const legacy = await seedProfile(a.workspace.id, { linkedUserId: roleUser(a, 'MANAGER').user.id, pin: MANAGER_TEST_PIN, pinLength: null });
    expect(errorCodeOf(await signIn(device.token, legacy.id, MANAGER_TEST_PIN))).toBe('PIN_UPDATE_REQUIRED');
    // A USER member with an unknown length keeps signing in.
    const user = await seedProfile(a.workspace.id, { linkedUserId: roleUser(a, 'USER').user.id, pinLength: null });
    expect((await signIn(device.token, user.id, TEST_PIN)).status).toBe(200);
  });
});
