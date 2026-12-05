/**
 * Profiles with PIN and operators of bar devices (docs/DEVICES.md "Operators", stage D4): signing in with a PIN, the
 * failure budgets, every end condition of an operator session, the effective role and the `manage` tier, attribution
 * with `attributeProfiles` off and on, the management of profiles, what is kept of ended sessions (nothing without
 * attribution, 90 days with it), the device defaults and the `operator` event topic. The generic suites (auth matrix,
 * tenant isolation) cover operators as callers over every operation.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../../../prisma/prisma';
import { deviceSessionHandler } from '@lib/devices/handlers';
import { deviceOperatorActivityHandler, deviceOperatorHandler, deviceProfilesHandler } from '@lib/devices/operatorHandlers';
import { pruneOperatorSessions, pruneOperatorSessionsPeriodically, resetOperatorRetentionForTests } from '@lib/devices/operatorRetention';
import { OPERATOR_ENDED_HEADER } from '@lib/devices/operatorCookie';
import { DEVICE_PIN_FAILURE_LIMIT, PROFILE_HARD_LOCK_FAILURES, PROFILE_LOCK_MINUTES } from '@lib/profiles/lockout';
import { MAX_PROFILES, OPERATOR_MAX_SESSION_MS } from '@lib/profiles/config';
import { MAX_AUTO_LOCK_SECONDS } from '@lib/devices/config';
import exportHandler from '@lib/backup/exportHandler';
import importHandler from '@lib/backup/importHandler';
import * as profilesApi from '@lib/api/v1/profiles';
import { addHandler, collectionHandler as queueHandler, itemHandler as queueItemHandler } from '@lib/api/v1/queue';
import { cocktailsAddHandler, cocktailsItemHandler, logsCollectionHandler, logsItemHandler } from '@lib/api/v1/statistics';
import { collectionHandler as auditLogsHandler } from '@lib/api/v1/auditLogs';
import { availabilityHandler } from '@lib/api/v1/cocktails';
import { collectionHandler as glassesHandler, itemHandler as glassItemHandler } from '@lib/api/v1/glasses';
import { collectionHandler as calculationsHandler } from '@lib/api/v1/calculations';
import { itemHandler as workspaceUsersItemHandler } from '@lib/api/v1/workspaceUsers';
import { leaveHandler } from '@lib/api/v1/leave';
import { settingsHandler } from '@lib/api/v1/workspace';
import { DEFAULT_HEARTBEAT_MS, DEFAULT_MAX_STREAMS_PER_PRINCIPAL, DEFAULT_RECHECK_MS } from '@lib/events/hub';
import { getWorkspaceEventHub } from '@lib/events/stream';
import { STATION_COLORS } from '@lib/stations/palette';
import type { AuditLogDto } from '@lib/schemas/auditLogs';
import type { DeviceProfilesDto, DeviceSessionDto } from '@lib/schemas/devices';
import type { OwnProfileDto, ProfileDto } from '@lib/schemas/profiles';
import type { QueueItemDto } from '@lib/schemas/queue';
import type { CocktailStatisticItemDto } from '@lib/schemas/statistics';
import { deviceCookie, seedDevice, type SeededDevice } from '@test/helpers/devices';
import { seedApiKey } from '@test/helpers/dbFixtures';
import { openStream } from '@test/helpers/eventStream';
import { seedContent } from '@test/helpers/fixtures/g3';
import { invokeHandler, type HandlerResult } from '@test/helpers/invokeHandler';
import { MANAGER_TEST_PIN, operatorCookieOf, operatorCookies, seedOperatorSession, seedProfile, TEST_PIN } from '@test/helpers/profiles';
import { callAs, dataOf, errorCodeOf, roleUser, seedTenantPair, type Caller } from '@test/helpers/scenario';

const MINUTE = 60 * 1000;
const SAME_ORIGIN = { host: 'bar.test', origin: 'http://bar.test', 'sec-fetch-site': 'same-origin' };

function expectStatus(result: HandlerResult, status: number) {
  expect(result.status, JSON.stringify(result.json)).toBe(status);
}

const signIn = (deviceToken: string, profileId: string, pin: string, headers: Record<string, string> = SAME_ORIGIN) =>
  invokeHandler(deviceOperatorHandler, { method: 'POST', body: { profileId, pin }, headers: { ...headers, ...deviceCookie(deviceToken) } });
const lock = (deviceToken: string, operatorToken: string) =>
  invokeHandler(deviceOperatorHandler, { method: 'DELETE', headers: { ...SAME_ORIGIN, ...operatorCookies(deviceToken, operatorToken) } });
const picker = (deviceToken: string) => invokeHandler(deviceProfilesHandler, { method: 'GET', headers: deviceCookie(deviceToken) });
const sessionOf = (deviceToken: string, operatorToken?: string) =>
  invokeHandler(deviceSessionHandler, { method: 'GET', headers: operatorToken ? operatorCookies(deviceToken, operatorToken) : deviceCookie(deviceToken) });
const activity = (deviceToken: string, operatorToken: string) =>
  invokeHandler(deviceOperatorActivityHandler, { method: 'POST', headers: { ...SAME_ORIGIN, ...operatorCookies(deviceToken, operatorToken) } });

/** Signs in with the PIN and returns the token of the new `cm-operator` cookie. */
async function signedIn(device: SeededDevice, profileId: string, pin = TEST_PIN): Promise<string> {
  const result = await signIn(device.token, profileId, pin);
  expectStatus(result, 200);
  return operatorCookieOf(result)!.token;
}

const operatorOf = (device: SeededDevice, operatorToken: string): Caller => ({ deviceToken: device.token, operatorToken });
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
const sessionRow = (token: string) => prisma.deviceOperatorSession.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) } });
/** Without attribution an ended session leaves nothing behind. */
async function expectDeleted(token: string) {
  expect(await prisma.deviceOperatorSession.findUnique({ where: { tokenHash: tokenHash(token) } })).toBeNull();
}
/** "Zuletzt angemeldet" of a profile. */
const lastUsedAt = async (profileId: string) => (await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: profileId } })).lastUsedAt;
const setting = (workspaceId: string, key: 'attributeProfiles' | 'minPinLength' | 'deviceAutoLockSeconds', value: string) =>
  prisma.workspaceSetting.upsert({
    where: { workspaceId_setting: { workspaceId, setting: key } },
    create: { workspaceId, setting: key, value },
    update: { value },
  });

beforeEach(() => {
  resetOperatorRetentionForTests();
});

afterEach(() => {
  getWorkspaceEventHub().configure({
    maxStreamsPerPrincipal: DEFAULT_MAX_STREAMS_PER_PRINCIPAL,
    heartbeatMs: DEFAULT_HEARTBEAT_MS,
    recheckMs: DEFAULT_RECHECK_MS,
  });
});

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

describe('signing in on a device', () => {
  it('signs a profile in with its PIN: an httpOnly cookie for 12 hours, stored as a hash, bound to the device', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const { cocktail } = await seedContent(workspaceId);
    const anna = await seedProfile(workspaceId, { name: 'Anna', color: STATION_COLORS.green });
    const device = await seedDevice(workspaceId, { requireOperator: true });

    const list = await picker(device.token);
    expectStatus(list, 200);
    expect(list.headers['Cache-Control']).toBe('no-store');
    expect(dataOf<DeviceProfilesDto>(list)).toEqual({
      profiles: [{ id: anna.id, name: 'Anna', color: STATION_COLORS.green, lockedForSeconds: null, hardLocked: false }],
      deviceLockedForSeconds: null,
    });

    // Not from another site.
    expectStatus(await signIn(device.token, anna.id, TEST_PIN, { host: 'bar.test', 'sec-fetch-site': 'cross-site' }), 403);

    const result = await signIn(device.token, anna.id, TEST_PIN);
    expectStatus(result, 200);
    const cookie = operatorCookieOf(result)!;
    expect(cookie.attributes).toEqual(['Path=/', `Max-Age=${OPERATOR_MAX_SESSION_MS / 1000}`, 'HttpOnly', 'SameSite=Lax']);
    const session = dataOf<DeviceSessionDto>(result);
    expect(session.device.access).toBe('bar');
    expect(session.operator).toEqual({
      profileId: anna.id,
      name: 'Anna',
      color: STATION_COLORS.green,
      role: 'USER',
      attributed: false,
      autoLockSeconds: 300,
      lockInSeconds: expect.any(Number),
    });
    expect(session.operator!.lockInSeconds).toBeGreaterThan(295);
    expect(session.profilesAvailable).toBe(true);
    // Neither PIN nor token are stored or answered.
    expect(JSON.stringify(result.json)).not.toContain(TEST_PIN);
    const row = await sessionRow(cookie.token);
    expect(JSON.stringify(row)).not.toContain(cookie.token);
    expect(row).toMatchObject({ deviceId: device.id, profileId: anna.id, pinVersion: 1, endedAt: null });

    // `requireOperator`: anonymous the device reads only, its operator works the bar.
    const query = { workspaceId };
    expectStatus(await callAs({ deviceToken: device.token }, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } }), 403);
    expectStatus(await callAs(operatorOf(device, cookie.token), addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } }), 200);
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, cookie.token)).operator?.name).toBe('Anna');

    // Bound to its device: on another device of the bar the cookie is cleared and the request runs without operator.
    const other = await seedDevice(workspaceId, { requireOperator: true });
    const elsewhere = await callAs(operatorOf(other, cookie.token), addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } });
    expectStatus(elsewhere, 403);
    expect(elsewhere.headers[OPERATOR_ENDED_HEADER]).toBe('ended');
    expect(operatorCookieOf(elsewhere)).toMatchObject({ token: '', maxAge: 0 });
    expect((await sessionRow(cookie.token)).endedAt).toBeNull();

    // Signing in another profile replaces the operator of the device (the bar does not attribute profiles, so the ended
    // session is deleted, like every ended session below).
    const ben = await seedProfile(workspaceId, { name: 'Ben' });
    const benToken = await signedIn(device, ben.id);
    await expectDeleted(cookie.token);
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, benToken)).operator?.name).toBe('Ben');
  });

  it("an answer to a request sent before a switch keeps the new operator's cookie; without an operator it clears it", async () => {
    // The switch notifies the device's streams before the sign-in answers: the reload they start still carries the
    // previous operator's cookie. Its answer arrives after the sign-in, and clearing the cookie there deleted the new one.
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const device = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId, { name: 'Anna' });
    const ben = await seedProfile(workspaceId, { name: 'Ben' });
    const annaToken = await signedIn(device, anna.id);
    const benToken = await signedIn(device, ben.id);

    const staleSession = await sessionOf(device.token, annaToken);
    expectStatus(staleSession, 200);
    expect(dataOf<DeviceSessionDto>(staleSession).operator).toBeNull();
    expect(operatorCookieOf(staleSession)).toBeUndefined();
    const staleRead = await callAs(operatorOf(device, annaToken), queueHandler, { method: 'GET', query: { workspaceId } });
    expectStatus(staleRead, 200);
    expect(staleRead.headers[OPERATOR_ENDED_HEADER]).toBe('ended');
    expect(operatorCookieOf(staleRead)).toBeUndefined();
    const staleActivity = await activity(device.token, annaToken);
    expect(dataOf<{ operator: unknown }>(staleActivity).operator).toBeNull();
    expect(operatorCookieOf(staleActivity)).toBeUndefined();
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, benToken)).operator?.name).toBe('Ben');

    // Once the device has no operator, an ended cookie is cleared as before.
    expectStatus(await lock(device.token, benToken), 200);
    expect(operatorCookieOf(await sessionOf(device.token, annaToken))).toMatchObject({ token: '', maxAge: 0 });
  });

  it('answers every failure as "PIN falsch": wrong PIN, unknown, archived, other bar, other station; all count for the device', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const tiki = await prisma.barStation.create({ data: { workspaceId, name: 'Tiki' } });
    const tresen = await prisma.barStation.create({ data: { workspaceId, name: 'Tresen', sortOrder: 1 } });
    const device = await seedDevice(workspaceId, { stationIds: [tresen.id] });
    const anna = await seedProfile(workspaceId);
    const archived = await seedProfile(workspaceId, { name: 'Alt', archivedAt: new Date() });
    const foreign = await seedProfile(b.workspace.id, { name: 'Fremd' });
    const tikiOnly = await seedProfile(workspaceId, { name: 'Tiki', stationIds: [tiki.id] });
    const everywhere = await seedProfile(workspaceId, { name: 'Tresen', stationIds: [tresen.id, tiki.id] });

    // The picker shows profiles without stations and those that share a station with the device.
    expect(dataOf<DeviceProfilesDto>(await picker(device.token)).profiles.map((profile) => profile.name)).toEqual(['Anna', 'Tresen']);

    for (const [profileId, pin] of [
      [anna.id, '0000'],
      ['no-such-profile', TEST_PIN],
      [archived.id, TEST_PIN],
      [foreign.id, TEST_PIN],
      [tikiOnly.id, TEST_PIN],
      [anna.id, '12'],
    ] as const) {
      const result = await signIn(device.token, profileId, pin);
      expectStatus(result, 400);
      expect(result.json).toEqual({ error: { code: 'PIN_INVALID', message: 'The PIN is wrong' } });
      expect(operatorCookieOf(result)).toBeUndefined();
    }
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).failedPinAttempts).toBe(6);
    // Only the existing, usable profile counts its own failures.
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: anna.id } })).failedAttempts).toBe(2);
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: foreign.id } })).failedAttempts).toBe(0);

    await signedIn(device, everywhere.id);
    // A success resets the profile, not the device.
    await signedIn(device, anna.id);
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: anna.id } })).failedAttempts).toBe(0);
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).failedPinAttempts).toBe(6);
  });

  it(`locks a profile after every 5 wrong PINs (${PROFILE_LOCK_MINUTES.join(', ')} minutes) and for good after ${PROFILE_HARD_LOCK_FAILURES}; audits it, and a manager unlocks it`, async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);
    const resetDevice = () => prisma.workspaceDevice.update({ where: { id: device.id }, data: { failedPinAttempts: 0, pinFailureWindowStartAt: null } });
    const issuesOf = (result: Awaited<ReturnType<typeof signIn>>) =>
      (result.json as { error: { issues: { retryAfterSeconds: number | null; hardLocked: boolean } } }).error.issues;
    const timedLocks = async (ladder: number[]) => {
      for (const minutes of ladder) {
        for (let attempt = 1; attempt <= 4; attempt++) expectStatus(await signIn(device.token, anna.id, '9999'), 400);
        const locked = await signIn(device.token, anna.id, '9999');
        expectStatus(locked, 429);
        expect(errorCodeOf(locked)).toBe('PROFILE_LOCKED');
        const { retryAfterSeconds: seconds, hardLocked } = issuesOf(locked);
        expect(hardLocked).toBe(false);
        expect(seconds).toBeGreaterThan(minutes * 60 - 5);
        expect(seconds).toBeLessThanOrEqual(minutes * 60);
        expect(Number(locked.headers['Retry-After'])).toBe(seconds);
        // While locked even the right PIN is refused without a check, and nothing counts.
        expect(errorCodeOf(await signIn(device.token, anna.id, TEST_PIN))).toBe('PROFILE_LOCKED');
        expect(dataOf<DeviceProfilesDto>(await picker(device.token)).profiles[0]!.lockedForSeconds).toBeGreaterThan(0);
        // The lock ran out.
        await prisma.workspaceProfile.update({ where: { id: anna.id }, data: { lockedUntil: new Date(Date.now() - 1000) } });
        await resetDevice();
      }
    };
    const hardLock = async () => {
      for (let attempt = 1; attempt <= 4; attempt++) expectStatus(await signIn(device.token, anna.id, '9999'), 400);
      const locked = await signIn(device.token, anna.id, '9999');
      expectStatus(locked, 429);
      expect(errorCodeOf(locked)).toBe('PROFILE_LOCKED');
      expect(issuesOf(locked)).toEqual({ retryAfterSeconds: null, hardLocked: true });
      expect(locked.headers['Retry-After']).toBeUndefined();
      // Time does not lift it: a year later the right PIN is still refused, unchecked.
      await prisma.workspaceProfile.update({ where: { id: anna.id }, data: { pinHardLockedAt: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) } });
      const later = await signIn(device.token, anna.id, TEST_PIN);
      expect(issuesOf(later)).toEqual({ retryAfterSeconds: null, hardLocked: true });
      expect(dataOf<DeviceProfilesDto>(await picker(device.token)).profiles[0]).toMatchObject({ lockedForSeconds: null, hardLocked: true });
      const listed = await callAs(manager, profilesApi.collectionHandler, { method: 'GET', query: { workspaceId } });
      expect(dataOf<ProfileDto[]>(listed)[0]).toMatchObject({ id: anna.id, lockedUntil: null, hardLocked: true });
      await resetDevice();
    };
    const unlock = async () => {
      const unlocked = await callAs(manager, profilesApi.unlockHandler, { method: 'POST', query: { workspaceId, profileId: anna.id } });
      expect(dataOf<ProfileDto>(unlocked)).toMatchObject({ id: anna.id, lockedUntil: null, hardLocked: false });
    };

    await timedLocks([5, 15]);
    await hardLock();
    const locks = await prisma.auditLog.findMany({ where: { entityType: 'WorkspaceProfile', entityId: anna.id }, orderBy: { createdAt: 'asc' } });
    expect(locks).toHaveLength(3);
    expect(locks[0]).toMatchObject({ userId: null, deviceId: device.id, snapshot: { reason: 'pin attempts', failedAttempts: 5, hardLocked: false } });
    expect(locks[2]).toMatchObject({
      userId: null,
      deviceId: device.id,
      snapshot: { reason: 'pin attempts', failedAttempts: 15, hardLocked: true, lockedUntil: null },
    });
    expect(JSON.stringify(locks)).not.toContain('9999');
    expect(JSON.stringify(locks)).not.toContain(TEST_PIN);

    // The manager lifts the hard lock (audited); the count starts over, the escalation goes on: 60, then 240 minutes.
    await unlock();
    const unlockAudit = await prisma.auditLog.findFirst({ where: { entityId: anna.id, userId: manager.user.id }, orderBy: { createdAt: 'asc' } });
    expect(unlockAudit).toMatchObject({ snapshot: { reason: 'unlocked', hardLocked: false } });
    expect(JSON.stringify(unlockAudit!.changes)).toContain('hardLocked');
    await timedLocks([60, 240]);
    await hardLock();

    // Unlocked once more, a correct PIN resets the count and the escalation.
    await unlock();
    await signedIn(device, anna.id);
    expect(await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: anna.id } })).toMatchObject({
      failedAttempts: 0,
      pinLockLevel: 0,
      lockedUntil: null,
      pinHardLockedAt: null,
    });
    await resetDevice();
    await timedLocks([5]);
  });

  it('a hard lock ends with a new PIN: the member sets their own, a manager resets the PIN of staff', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const member = roleUser(a, 'USER');
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const own = await seedProfile(workspaceId, { linkedUserId: member.user.id, name: 'Uli', pinHardLockedAt: new Date(), failedAttempts: 15, pinLockLevel: 2 });
    const staff = await seedProfile(workspaceId, { name: 'Aushilfe', pinHardLockedAt: new Date(), failedAttempts: 15, pinLockLevel: 2 });
    expect(errorCodeOf(await signIn(device.token, own.id, TEST_PIN))).toBe('PROFILE_LOCKED');
    expect(dataOf<OwnProfileDto>(await callAs(member, profilesApi.ownProfileHandler, { method: 'GET', query: { workspaceId } })).profile).toMatchObject({
      hardLocked: true,
      lockedUntil: null,
    });

    const saved = await callAs(member, profilesApi.ownProfileHandler, {
      method: 'PUT',
      query: { workspaceId },
      body: { displayName: 'Uli', color: STATION_COLORS.blue, pin: '2580' },
    });
    expect(dataOf<OwnProfileDto>(saved).profile).toMatchObject({ hardLocked: false, lockedUntil: null });
    await signedIn(device, own.id, '2580');

    const reset = await callAs(manager, profilesApi.resetPinHandler, { method: 'POST', query: { workspaceId, profileId: staff.id }, body: { pin: '1470' } });
    expect(dataOf<ProfileDto>(reset)).toMatchObject({ hardLocked: false, lockedUntil: null });
    await signedIn(device, staff.id, '1470');
    for (const id of [own.id, staff.id]) {
      expect(await prisma.workspaceProfile.findUniqueOrThrow({ where: { id } })).toMatchObject({
        failedAttempts: 0,
        pinLockLevel: 0,
        pinHardLockedAt: null,
        pinLength: 4,
      });
    }
  });

  it(`locks PIN entry on the whole device after ${DEVICE_PIN_FAILURE_LIMIT} wrong PINs within 10 minutes, for 10 minutes`, async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const device = await seedDevice(workspaceId);
    const other = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);

    // Failures older than the window start a new one.
    await prisma.workspaceDevice.update({
      where: { id: device.id },
      data: { failedPinAttempts: 19, pinFailureWindowStartAt: new Date(Date.now() - 11 * MINUTE) },
    });
    expectStatus(await signIn(device.token, 'unknown', TEST_PIN), 400);
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).failedPinAttempts).toBe(1);

    for (let attempt = 2; attempt < DEVICE_PIN_FAILURE_LIMIT; attempt++) expectStatus(await signIn(device.token, 'unknown', TEST_PIN), 400);
    const locked = await signIn(device.token, 'unknown', TEST_PIN);
    expectStatus(locked, 429);
    expect(errorCodeOf(locked)).toBe('DEVICE_PIN_LOCKED');
    expect((locked.json as { error: { issues: { retryAfterSeconds: number } } }).error.issues.retryAfterSeconds).toBeGreaterThan(595);

    // Every profile of this device waits, also with the right PIN; another device of the bar does not.
    expect(errorCodeOf(await signIn(device.token, anna.id, TEST_PIN))).toBe('DEVICE_PIN_LOCKED');
    expect(dataOf<DeviceProfilesDto>(await picker(device.token)).deviceLockedForSeconds).toBeGreaterThan(595);
    await signedIn(other, anna.id);
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceDevice', entityId: device.id } })).toMatchObject({
      userId: null,
      deviceId: device.id,
      snapshot: { reason: 'pin attempts' },
    });

    await prisma.workspaceDevice.update({ where: { id: device.id }, data: { pinLockedUntil: new Date(Date.now() - 1000) } });
    await signedIn(device, anna.id);
  });

  it('serializes parallel attempts, so the budgets cannot be overshot', async () => {
    const { a } = await seedTenantPair();
    const device = await seedDevice(a.workspace.id);
    const results = await Promise.all(Array.from({ length: 25 }, () => signIn(device.token, 'unknown', TEST_PIN)));
    expect(results.filter((result) => result.status === 400)).toHaveLength(DEVICE_PIN_FAILURE_LIMIT - 1);
    expect(results.filter((result) => errorCodeOf(result) === 'DEVICE_PIN_LOCKED')).toHaveLength(25 - DEVICE_PIN_FAILURE_LIMIT + 1);
  });

  it('a lock signs the operator out; the next sign-in needs the PIN again', async () => {
    const { a } = await seedTenantPair();
    const device = await seedDevice(a.workspace.id, { requireOperator: true });
    const anna = await seedProfile(a.workspace.id);
    const token = await signedIn(device, anna.id);

    const locked = await lock(device.token, token);
    expectStatus(locked, 200);
    expect(dataOf<DeviceSessionDto>(locked)).toMatchObject({ operator: null, device: { access: 'read' } });
    expect(operatorCookieOf(locked)).toMatchObject({ token: '', maxAge: 0 });
    await expectDeleted(token);
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, token)).operator).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// End conditions
// ---------------------------------------------------------------------------

describe('end of an operator session', () => {
  it('locks after the inactivity of the bar default, or of the device; activity and writes keep it', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const { cocktail } = await seedContent(workspaceId);
    const anna = await seedProfile(workspaceId);
    const device = await seedDevice(workspaceId);
    const overridden = await seedDevice(workspaceId, { autoLockSeconds: 600 });
    const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000);

    // Default of the bar: 300 seconds.
    const fresh = await seedOperatorSession(device.id, anna.id, { lastActivityAt: at(290) });
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, fresh)).operator).toMatchObject({ autoLockSeconds: 300 });
    const stale = await seedOperatorSession(device.id, anna.id, { lastActivityAt: at(301) });
    const timedOut = await sessionOf(device.token, stale);
    expect(dataOf<DeviceSessionDto>(timedOut).operator).toBeNull();
    expect(operatorCookieOf(timedOut)).toMatchObject({ token: '', maxAge: 0 });
    await expectDeleted(stale);

    // The bar sets 120 seconds; a device with its own 600 seconds keeps it.
    await setting(workspaceId, 'deviceAutoLockSeconds', '120');
    expect(
      dataOf<DeviceSessionDto>(await sessionOf(device.token, await seedOperatorSession(device.id, anna.id, { lastActivityAt: at(121) }))).operator,
    ).toBeNull();
    const own = await seedOperatorSession(overridden.id, anna.id, { lastActivityAt: at(301) });
    expect(dataOf<DeviceSessionDto>(await sessionOf(overridden.token, own)).operator).toMatchObject({ autoLockSeconds: 600 });

    // Reads do not count as activity; the client's activity signal and writes do (at most every 30 seconds).
    const working = await seedOperatorSession(device.id, anna.id, { lastActivityAt: at(60) });
    await callAs(operatorOf(device, working), queueHandler, { method: 'GET', query: { workspaceId } });
    expect((await sessionRow(working)).lastActivityAt.getTime()).toBeLessThan(Date.now() - 55_000);
    const signal = await activity(device.token, working);
    expect(dataOf<{ operator: { lockInSeconds: number } }>(signal).operator.lockInSeconds).toBeGreaterThan(115);
    expect((await sessionRow(working)).lastActivityAt.getTime()).toBeGreaterThan(Date.now() - 5_000);
    await prisma.deviceOperatorSession.updateMany({ where: { profileId: anna.id, endedAt: null, deviceId: device.id }, data: { lastActivityAt: at(60) } });
    expectStatus(await callAs(operatorOf(device, working), addHandler, { method: 'POST', query: { workspaceId }, body: { cocktailId: cocktail.id } }), 200);
    expect((await sessionRow(working)).lastActivityAt.getTime()).toBeGreaterThan(Date.now() - 5_000);
    // Without an operator the signal tells so.
    expect(dataOf<{ operator: null }>(await activity(device.token, stale)).operator).toBeNull();
  });

  it('ends 12 hours after the PIN, whatever the activity', async () => {
    const { a } = await seedTenantPair();
    const anna = await seedProfile(a.workspace.id);
    const device = await seedDevice(a.workspace.id);
    const token = await seedOperatorSession(device.id, anna.id, {
      startedAt: new Date(Date.now() - OPERATOR_MAX_SESSION_MS - 1000),
      lastActivityAt: new Date(),
    });
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, token)).operator).toBeNull();
    await expectDeleted(token);
    // Close to the maximum, the device learns when it locks at the latest.
    const late = await seedOperatorSession(device.id, anna.id, {
      startedAt: new Date(Date.now() - OPERATOR_MAX_SESSION_MS + 60_000),
      lastActivityAt: new Date(),
    });
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, late)).operator?.lockInSeconds).toBeLessThanOrEqual(60);
  });

  it('a PIN reset ends the sessions of the profile on every device; the old PIN no longer works', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const anna = await seedProfile(workspaceId);
    const tresen = await seedDevice(workspaceId);
    const kasse = await seedDevice(workspaceId);
    const tokens = [await signedIn(tresen, anna.id), await signedIn(kasse, anna.id)];
    await prisma.workspaceProfile.update({ where: { id: anna.id }, data: { failedAttempts: 3 } });

    const reset = await callAs(manager, profilesApi.resetPinHandler, { method: 'POST', query: { workspaceId, profileId: anna.id }, body: { pin: '2468' } });
    expectStatus(reset, 200);
    expect(JSON.stringify(reset.json)).not.toContain('2468');
    for (const token of tokens) await expectDeleted(token);
    expect(await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: anna.id } })).toMatchObject({ pinVersion: 2, failedAttempts: 0 });

    const ended = await callAs(operatorOf(tresen, tokens[0]!), queueHandler, { method: 'GET', query: { workspaceId } });
    expectStatus(ended, 200);
    expect(ended.headers[OPERATOR_ENDED_HEADER]).toBe('ended');
    expectStatus(await signIn(tresen.token, anna.id, TEST_PIN), 400);
    await signedIn(tresen, anna.id, '2468');

    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'WorkspaceProfile', entityId: anna.id, userId: manager.user.id } });
    expect(audit).toMatchObject({ snapshot: { reason: 'pin reset', pinVersion: 2 } });
    expect(JSON.stringify(audit)).not.toContain('2468');
  });

  it("ends a member's operator at once when the member is removed, and archives the profile", async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const owner = roleUser(a, 'OWNER');
    const user = roleUser(a, 'USER');
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const userProfile = await seedProfile(workspaceId, { linkedUserId: user.user.id, name: 'Uli' });
    const managerProfile = await seedProfile(workspaceId, { linkedUserId: manager.user.id, name: 'Mia', pin: MANAGER_TEST_PIN });
    const userToken = await signedIn(device, userProfile.id);

    expectStatus(await callAs(owner, workspaceUsersItemHandler, { method: 'DELETE', query: { workspaceId, userId: user.user.id } }), 200);
    await expectDeleted(userToken);
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: userProfile.id } })).archivedAt).not.toBeNull();
    expect(dataOf<DeviceProfilesDto>(await picker(device.token)).profiles.map((profile) => profile.name)).toEqual(['Mia']);

    // Removed elsewhere (here: the account is deleted): the next request notices it, ends the session and archives.
    const managerToken = await signedIn(device, managerProfile.id, MANAGER_TEST_PIN);
    await prisma.user.delete({ where: { id: manager.user.id } });
    expect(dataOf<DeviceSessionDto>(await sessionOf(device.token, managerToken)).operator).toBeNull();
    await expectDeleted(managerToken);
    expect(await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: managerProfile.id } })).toMatchObject({ linkedUserId: null, isMemberProfile: true });
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: managerProfile.id } })).archivedAt).not.toBeNull();
    // It never turns into a profile without an account.
    expectStatus(await signIn(device.token, managerProfile.id, TEST_PIN), 400);
  });

  it('a member who leaves the bar takes their profile along', async () => {
    const { a } = await seedTenantPair();
    const user = roleUser(a, 'USER');
    const device = await seedDevice(a.workspace.id);
    const profile = await seedProfile(a.workspace.id, { linkedUserId: user.user.id });
    const token = await signedIn(device, profile.id);
    expectStatus(await callAs(user, leaveHandler, { method: 'POST', query: { workspaceId: a.workspace.id } }), 200);
    await expectDeleted(token);
    expect((await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: profile.id } })).archivedAt).not.toBeNull();
  });

  it('archiving a profile ends its sessions at once; restoring it brings it back to the picker', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);
    const token = await signedIn(device, anna.id);

    expect(dataOf(await callAs(manager, profilesApi.itemHandler, { method: 'DELETE', query: { workspaceId, profileId: anna.id } }))).toEqual({ count: 1 });
    await expectDeleted(token);
    expect(dataOf<DeviceProfilesDto>(await picker(device.token)).profiles).toEqual([]);
    expect(dataOf(await callAs(manager, profilesApi.itemHandler, { method: 'DELETE', query: { workspaceId, profileId: anna.id } }))).toEqual({ count: 0 });

    const restored = await callAs(manager, profilesApi.itemHandler, { method: 'PATCH', query: { workspaceId, profileId: anna.id }, body: { archived: false } });
    expect(dataOf<ProfileDto>(restored).archivedAt).toBeNull();
    await signedIn(device, anna.id);
  });

  it('revoking the device ends its operator session', async () => {
    const { a } = await seedTenantPair();
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(a.workspace.id);
    const token = await signedIn(device, (await seedProfile(a.workspace.id)).id);
    const { itemHandler } = await import('@lib/api/v1/devices');
    await callAs(manager, itemHandler, { method: 'DELETE', query: { workspaceId: a.workspace.id, deviceId: device.id } });
    await expectDeleted(token);
  });
});

// ---------------------------------------------------------------------------
// What is kept of ended sessions
// ---------------------------------------------------------------------------

describe('ended operator sessions and privacy', () => {
  it('while the bar attributes profiles, every ended session stays with its time and reason', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const member = roleUser(a, 'USER');
    await setting(workspaceId, 'attributeProfiles', 'true');
    const anna = await seedProfile(workspaceId);
    const ben = await seedProfile(workspaceId, { name: 'Ben' });
    const uli = await seedProfile(workspaceId, { linkedUserId: member.user.id, name: 'Uli' });
    const [tresen, kasse, terrasse, lager] = [
      await seedDevice(workspaceId),
      await seedDevice(workspaceId),
      await seedDevice(workspaceId),
      await seedDevice(workspaceId),
    ];
    const ago = (ms: number) => new Date(Date.now() - ms);

    const locked = await signedIn(tresen, anna.id);
    await lock(tresen.token, locked);
    const switched = await signedIn(tresen, anna.id);
    const revoked = await signedIn(tresen, ben.id);
    const timedOut = await seedOperatorSession(kasse.id, anna.id, { lastActivityAt: ago(301_000) });
    await sessionOf(kasse.token, timedOut);
    const tooOld = await seedOperatorSession(kasse.id, anna.id, { startedAt: ago(OPERATOR_MAX_SESSION_MS + 1000), lastActivityAt: new Date() });
    await sessionOf(kasse.token, tooOld);
    const pinChanged = await signedIn(terrasse, anna.id);
    await callAs(manager, profilesApi.resetPinHandler, { method: 'POST', query: { ...query, profileId: anna.id }, body: { pin: '2468' } });
    const memberRemoved = await signedIn(lager, uli.id);
    await callAs(roleUser(a, 'OWNER'), workspaceUsersItemHandler, { method: 'DELETE', query: { ...query, userId: member.user.id } });
    const { itemHandler } = await import('@lib/api/v1/devices');
    await callAs(manager, itemHandler, { method: 'DELETE', query: { ...query, deviceId: tresen.id } });

    for (const [token, endReason] of [
      [locked, 'LOCK'],
      [switched, 'SWITCH'],
      [timedOut, 'TIMEOUT'],
      [tooOld, 'MAX_AGE'],
      [pinChanged, 'PIN_CHANGED'],
      [memberRemoved, 'MEMBER_REMOVED'],
      [revoked, 'REVOKED'],
    ] as const) {
      expect(await sessionRow(token), endReason).toMatchObject({ endReason, endedAt: expect.any(Date) });
    }
  });

  it('switching the attribution off deletes the ended sessions of the bar at once; active ones and other bars stay', async () => {
    const { a, b } = await seedTenantPair();
    for (const tenant of [a, b]) await setting(tenant.workspace.id, 'attributeProfiles', 'true');
    const device = await seedDevice(a.workspace.id);
    const anna = await seedProfile(a.workspace.id);
    const ended = await signedIn(device, anna.id);
    const active = await signedIn(device, anna.id);
    const elsewhere = await seedDevice(b.workspace.id);
    const otherBar = await signedIn(elsewhere, (await seedProfile(b.workspace.id)).id);
    await lock(elsewhere.token, otherBar);
    expect(await sessionRow(ended)).toMatchObject({ endReason: 'SWITCH' });

    const off = await callAs(roleUser(a, 'ADMIN'), settingsHandler, {
      method: 'PUT',
      query: { workspaceId: a.workspace.id },
      body: { setting: 'attributeProfiles', value: 'false' },
    });
    expectStatus(off, 200);
    await expectDeleted(ended);
    expect((await sessionRow(active)).endedAt).toBeNull();
    expect(await sessionRow(otherBar)).toMatchObject({ endReason: 'LOCK' });
    // From now on a session is deleted when it ends.
    await lock(device.token, active);
    await expectDeleted(active);
  });

  it('a backup import that switches the attribution off deletes them as well', async () => {
    const { a, b } = await seedTenantPair();
    await setting(a.workspace.id, 'attributeProfiles', 'true');
    await setting(b.workspace.id, 'attributeProfiles', 'false');
    const device = await seedDevice(a.workspace.id);
    const anna = await seedProfile(a.workspace.id);
    await prisma.workspaceProfile.update({ where: { id: anna.id }, data: { lastUsedAt: new Date() } });
    const ended = await seedOperatorSession(device.id, anna.id, { endedAt: new Date(), endReason: 'LOCK' });
    const backup = await callAs(roleUser(b, 'ADMIN'), exportHandler, { method: 'GET', query: { workspaceId: b.workspace.id } });
    expectStatus(backup, 200);

    const imported = await callAs(roleUser(a, 'ADMIN'), importHandler, {
      method: 'POST',
      query: { workspaceId: a.workspace.id },
      body: JSON.stringify(backup.json),
    });
    expectStatus(imported, 200);
    expect(await prisma.workspaceSetting.findFirst({ where: { workspaceId: a.workspace.id, setting: 'attributeProfiles' } })).toMatchObject({ value: 'false' });
    await expectDeleted(ended);
    expect(await lastUsedAt(anna.id)).toBeNull();
  });

  it('"Zuletzt angemeldet" is written only while the bar attributes profiles; switching it off clears it at once', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const put = (value: string) =>
      callAs(roleUser(a, 'ADMIN'), settingsHandler, { method: 'PUT', query: { workspaceId }, body: { setting: 'attributeProfiles', value } });
    const device = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);

    // Off (the default): not written, so the list has none.
    await signedIn(device, anna.id);
    expect(await lastUsedAt(anna.id)).toBeNull();

    // On: written with every sign-in.
    expectStatus(await put('true'), 200);
    const before = Date.now();
    await signedIn(device, anna.id);
    expect((await lastUsedAt(anna.id))!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const listed = dataOf<ProfileDto[]>(await callAs(roleUser(a, 'MANAGER'), profilesApi.collectionHandler, { method: 'GET', query: { workspaceId } }));
    expect(listed.find((profile) => profile.id === anna.id)?.lastUsedAt).toEqual(expect.any(String));
    // Another bar that attributes profiles keeps its own.
    await setting(b.workspace.id, 'attributeProfiles', 'true');
    const bea = await seedProfile(b.workspace.id, { name: 'Bea' });
    await signedIn(await seedDevice(b.workspace.id), bea.id);

    // Off again: cleared in the same transaction, and not written any more.
    expectStatus(await put('false'), 200);
    expect(await lastUsedAt(anna.id)).toBeNull();
    expect(await lastUsedAt(bea.id)).not.toBeNull();
    await signedIn(device, anna.id);
    expect(await lastUsedAt(anna.id)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Effective role and `manage`
// ---------------------------------------------------------------------------

describe('effective role of operators', () => {
  it('staff and USER members reach `bar`, MANAGER members `manage` (capped by `maxRole`); ADMIN and OWNER count as MANAGER', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const { cocktail, glass } = await seedContent(workspaceId);
    const device = await seedDevice(workspaceId, { baseAccess: 'VIEW' });
    const capped = await seedDevice(workspaceId, { maxRole: 'USER' });
    const operators: Array<[string, Caller, 'bar' | 'manage']> = [];
    operators.push(['staff', operatorOf(device, await signedIn(device, (await seedProfile(workspaceId, { name: 'Staff' })).id)), 'bar']);
    for (const role of ['USER', 'MANAGER', 'ADMIN', 'OWNER'] as const) {
      const member = roleUser(a, role);
      const profile = await seedProfile(workspaceId, { linkedUserId: member.user.id, name: role });
      operators.push([`${role} member`, operatorOf(device, await seedOperatorSession(device.id, profile.id)), role === 'USER' ? 'bar' : 'manage']);
      if (role === 'OWNER') operators.push(['OWNER member capped to USER', operatorOf(capped, await seedOperatorSession(capped.id, profile.id)), 'bar']);
    }

    for (const [name, caller, tier] of operators) {
      expect(
        dataOf<DeviceSessionDto>(await sessionOf((caller as { deviceToken: string }).deviceToken, (caller as { operatorToken: string }).operatorToken)).device
          .access,
        name,
      ).toBe(tier);
      expectStatus(await callAs(caller, addHandler, { method: 'POST', query, body: { cocktailId: cocktail.id } }), 200);
      const created = await callAs(caller, glassesHandler, { method: 'POST', query, body: { name: `Glas ${name}`, deposit: 0 } });
      if (tier === 'manage') expectStatus(created, 200);
      else expect(created.json).toMatchObject({ error: { code: 'FORBIDDEN', message: 'The device access does not allow this operation' } });
      // ADMIN operations (deleting content) have no device tier: refused like for anonymous callers, whatever the role.
      expectStatus(await callAs(caller, glassItemHandler, { method: 'DELETE', query: { ...query, glassId: glass.id } }), 401);
    }
    expect(await prisma.glass.count({ where: { workspaceId, name: { startsWith: 'Glas ' } } })).toBe(3);
  });

  it('writes over a member profile run as the member; the audit names device and, when attributed, the profile', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const content = await seedContent(workspaceId);
    const device = await seedDevice(workspaceId);
    const profile = await seedProfile(workspaceId, { linkedUserId: manager.user.id, name: 'Mia', pin: MANAGER_TEST_PIN });
    const caller = operatorOf(device, await signedIn(device, profile.id, MANAGER_TEST_PIN));
    const calcBody = {
      name: 'Hochzeit',
      showSalesStuff: true,
      calculationItems: [{ cocktailId: content.cocktail.id, plannedAmount: 20 }],
      ingredientShoppingUnits: [{ ingredientId: content.ingredient.id, unitId: content.unit.id, checked: false }],
    };

    const calculation = await callAs(caller, calculationsHandler, { method: 'POST', query, body: calcBody });
    expectStatus(calculation, 200);
    expect((await prisma.cocktailCalculation.findFirstOrThrow({ where: { workspaceId } })).updatedByUserId).toBe(manager.user.id);
    expect(await prisma.auditLog.findFirst({ where: { entityType: 'CocktailCalculation' } })).toMatchObject({
      userId: manager.user.id,
      deviceId: device.id,
      profileId: null,
    });

    await setting(workspaceId, 'attributeProfiles', 'true');
    const glass = await callAs(caller, glassesHandler, { method: 'POST', query, body: { name: 'Coupette', deposit: 0 } });
    expectStatus(glass, 200);
    const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'Glass', entityId: dataOf<{ id: string }>(glass).id } });
    expect(entry).toMatchObject({ userId: manager.user.id, deviceId: device.id, profileId: profile.id });
    const listed = dataOf<AuditLogDto[]>(await callAs(manager, auditLogsHandler, { method: 'GET', query: { ...query, entityType: 'Glass' } }));
    expect(listed[0]).toMatchObject({ user: { id: manager.user.id }, device: { id: device.id }, profile: { id: profile.id, name: 'Mia' } });

    // A profile without an account never writes what needs a user: calculations need `manage` anyway.
    const staff = operatorOf(device, await signedIn(device, (await seedProfile(workspaceId, { name: 'Aushilfe' })).id));
    expectStatus(await callAs(staff, calculationsHandler, { method: 'POST', query, body: calcBody }), 403);
    expect(await prisma.cocktailCalculation.count({ where: { workspaceId } })).toBe(1);
  });

  it('a MANAGER operator deletes a booking: audited with the member, the device and, when attributed, the profile', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const { cocktail } = await seedContent(workspaceId);
    const device = await seedDevice(workspaceId);
    const profile = await seedProfile(workspaceId, { linkedUserId: manager.user.id, name: 'Mia', pin: MANAGER_TEST_PIN });
    const caller = operatorOf(device, await signedIn(device, profile.id, MANAGER_TEST_PIN));
    const book = async () =>
      (await prisma.cocktailStatisticItem.create({ data: { workspaceId, cocktailId: cocktail.id, deviceId: device.id, date: new Date() } })).id;
    const auditOf = (id: string) => prisma.auditLog.findMany({ where: { entityType: 'CocktailStatisticItem', entityId: id } });

    // "Heutige Buchungen" uses the deletion of the booking logs.
    const first = await book();
    expectStatus(await callAs(caller, logsItemHandler, { method: 'DELETE', query: { ...query, cocktailStatisticId: first } }), 200);
    expect(await prisma.cocktailStatisticItem.count({ where: { id: first } })).toBe(0);
    expect(await auditOf(first)).toEqual([
      expect.objectContaining({
        action: 'DELETE',
        userId: manager.user.id,
        deviceId: device.id,
        profileId: null,
        snapshot: expect.objectContaining({ cocktailId: cocktail.id }),
      }),
    ]);

    // The same deletion under the statistics resource, while the bar attributes profiles.
    await setting(workspaceId, 'attributeProfiles', 'true');
    const second = await book();
    expectStatus(await callAs(caller, cocktailsItemHandler, { method: 'DELETE', query: { ...query, cocktailStatisticId: second } }), 200);
    expect(await auditOf(second)).toEqual([expect.objectContaining({ userId: manager.user.id, deviceId: device.id, profileId: profile.id })]);
    expectStatus(await callAs(caller, logsItemHandler, { method: 'DELETE', query: { ...query, cocktailStatisticId: second } }), 404);

    // Staff operators (bar rights) may not delete; the member's own deletion is audited without the device.
    const third = await book();
    const staff = operatorOf(device, await signedIn(device, (await seedProfile(workspaceId, { name: 'Aushilfe' })).id));
    expectStatus(await callAs(staff, logsItemHandler, { method: 'DELETE', query: { ...query, cocktailStatisticId: third } }), 403);
    expect(await auditOf(third)).toEqual([]);
    expectStatus(await callAs(manager, logsItemHandler, { method: 'DELETE', query: { ...query, cocktailStatisticId: third } }), 200);
    expect(await auditOf(third)).toEqual([expect.objectContaining({ action: 'DELETE', userId: manager.user.id, deviceId: null, profileId: null })]);
  });
});

// ---------------------------------------------------------------------------
// Attribution and privacy
// ---------------------------------------------------------------------------

describe('attribution of operators', () => {
  async function workTheBar(workspaceId: string, caller: Caller, cocktailId: string) {
    const query = { workspaceId };
    const [entry] = dataOf<QueueItemDto[]>(await callAs(caller, addHandler, { method: 'POST', query, body: { cocktailId } }));
    const started = dataOf<QueueItemDto>(
      await callAs(caller, queueItemHandler, { method: 'PUT', query: { ...query, queueItemId: entry!.id }, body: { inProgress: true } }),
    );
    const row = await prisma.cocktailQueue.findUniqueOrThrow({ where: { id: entry!.id } });
    const booked = dataOf<CocktailStatisticItemDto>(
      await callAs(caller, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId, queueItemId: entry!.id } }),
    );
    expectStatus(await callAs(caller, availabilityHandler, { method: 'PUT', query: { ...query, cocktailId }, body: { unavailable: true } }), 200);
    const statistic = await prisma.cocktailStatisticItem.findUniqueOrThrow({ where: { id: booked.id } });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'CocktailRecipe', entityId: cocktailId }, orderBy: { createdAt: 'desc' } });
    return { entry: entry!, started, row, booked, statistic, audit };
  }

  it('`attributeProfiles` off (default): queue, bookings and "heute aus" store only the device', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const member = roleUser(a, 'USER');
    const { cocktail } = await seedContent(workspaceId);
    const device = await seedDevice(workspaceId, { name: 'Tresen' });
    const profile = await seedProfile(workspaceId, { linkedUserId: member.user.id, name: 'Uli' });
    const result = await workTheBar(workspaceId, operatorOf(device, await signedIn(device, profile.id)), cocktail.id);

    expect(result.entry.origin).toMatchObject({ kind: 'device', id: device.id, name: 'Tresen' });
    expect(result.started.inProgressBy).toMatchObject({ kind: 'device', id: device.id });
    expect(result.row).toMatchObject({ createdByUserId: null, createdByDeviceId: device.id, createdByProfileId: null, inProgressByProfileId: null });
    expect(result.statistic).toMatchObject({ userId: null, deviceId: device.id, profileId: null });
    expect(result.booked).toMatchObject({ user: null, device: { id: device.id } });
    expect(result.booked).not.toHaveProperty('profile');
    expect(result.audit).toMatchObject({ userId: null, deviceId: device.id, profileId: null });
  });

  it('`attributeProfiles` on: also the profile, and the member of a member profile for bookings', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const member = roleUser(a, 'USER');
    const manager = roleUser(a, 'MANAGER');
    const { cocktail } = await seedContent(workspaceId);
    await setting(workspaceId, 'attributeProfiles', 'true');
    const device = await seedDevice(workspaceId, { name: 'Tresen' });
    const profile = await seedProfile(workspaceId, { linkedUserId: member.user.id, name: 'Uli', color: STATION_COLORS.violet });
    const result = await workTheBar(workspaceId, operatorOf(device, await signedIn(device, profile.id)), cocktail.id);

    expect(result.entry.origin).toEqual({ kind: 'profile', id: profile.id, name: 'Uli', color: STATION_COLORS.violet });
    expect(result.started.inProgressBy).toEqual({ kind: 'profile', id: profile.id, name: 'Uli', color: STATION_COLORS.violet });
    expect(result.row).toMatchObject({
      createdByUserId: member.user.id,
      createdByDeviceId: device.id,
      createdByProfileId: profile.id,
      inProgressByProfileId: profile.id,
    });
    expect(result.statistic).toMatchObject({ userId: member.user.id, deviceId: device.id, profileId: profile.id });
    expect(result.booked).toMatchObject({ user: { id: member.user.id }, device: { id: device.id }, profile: { id: profile.id, name: 'Uli' } });
    expect(result.audit).toMatchObject({ userId: member.user.id, deviceId: device.id, profileId: profile.id });
    const logs = dataOf<CocktailStatisticItemDto[]>(await callAs(manager, logsCollectionHandler, { method: 'GET', query: { workspaceId, search: 'uli' } }));
    expect(logs).toHaveLength(1);

    // Staff without an account: the profile, never a user.
    const staff = await seedProfile(workspaceId, { name: 'Aushilfe' });
    const staffResult = await workTheBar(workspaceId, operatorOf(device, await signedIn(device, staff.id)), cocktail.id);
    expect(staffResult.statistic).toMatchObject({ userId: null, deviceId: device.id, profileId: staff.id });
    expect(staffResult.row).toMatchObject({ createdByUserId: null, createdByProfileId: staff.id });
  });

  it('the queue shows archived profiles with their name; its ETag changes with a renamed profile', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const { cocktail } = await seedContent(workspaceId);
    await setting(workspaceId, 'attributeProfiles', 'true');
    const device = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);
    await callAs(operatorOf(device, await signedIn(device, anna.id)), addHandler, {
      method: 'POST',
      query: { workspaceId },
      body: { cocktailId: cocktail.id },
    });
    const first = await callAs(manager, queueHandler, { method: 'GET', query: { workspaceId } });
    await callAs(manager, profilesApi.itemHandler, {
      method: 'PATCH',
      query: { workspaceId, profileId: anna.id },
      body: { displayName: 'Anna B.', archived: true },
    });
    const second = await callAs(manager, queueHandler, { method: 'GET', query: { workspaceId } });
    expect(dataOf<QueueItemDto[]>(second)[0]!.origin).toMatchObject({ kind: 'profile', name: 'Anna B.' });
    expect(second.headers.ETag).not.toBe(first.headers.ETag);
  });
});

// ---------------------------------------------------------------------------
// Management
// ---------------------------------------------------------------------------

describe('management of profiles', () => {
  it('managers create and edit staff profiles; PINs are hashed, never answered, and changes are audited', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const manager = roleUser(a, 'MANAGER');
    const tiki = await prisma.barStation.create({ data: { workspaceId, name: 'Tiki' } });
    const foreignStation = await prisma.barStation.create({ data: { workspaceId: b.workspace.id, name: 'Fremd' } });

    const created = await callAs(manager, profilesApi.collectionHandler, {
      method: 'POST',
      query,
      body: { displayName: ' Anna ', color: STATION_COLORS.red, pin: '1357', stationIds: [tiki.id] },
    });
    expectStatus(created, 200);
    const profile = dataOf<ProfileDto>(created);
    expect(profile).toMatchObject({
      displayName: 'Anna',
      color: STATION_COLORS.red,
      kind: 'staff',
      member: null,
      stationIds: [tiki.id],
      archivedAt: null,
      lockedUntil: null,
    });
    expect(JSON.stringify(created.json)).not.toContain('1357');
    const row = await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: profile.id } });
    expect(row.pinHash).toMatch(/^\$2[aby]\$10\$/);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'WorkspaceProfile', entityId: profile.id } });
    expect(audit).toMatchObject({ userId: manager.user.id, action: 'CREATE', snapshot: { displayName: 'Anna', stations: ['Tiki'], kind: 'staff' } });
    expect(JSON.stringify(audit)).not.toContain(row.pinHash);

    const edited = await callAs(manager, profilesApi.itemHandler, {
      method: 'PATCH',
      query: { ...query, profileId: profile.id },
      body: { displayName: 'Anna K.', stationIds: [] },
    });
    expect(dataOf<ProfileDto>(edited)).toMatchObject({ displayName: 'Anna K.', stationIds: [] });

    for (const [body, code] of [
      [{ displayName: 'X', color: STATION_COLORS.red, pin: '13a7' }, 'VALIDATION_ERROR'],
      [{ displayName: 'X', color: '#123456', pin: '1357' }, 'VALIDATION_ERROR'],
      [{ displayName: 'X', color: STATION_COLORS.red, pin: '1357', stationIds: [foreignStation.id] }, 'INVALID_REFERENCE'],
    ] as const) {
      const refused = await callAs(manager, profilesApi.collectionHandler, { method: 'POST', query, body });
      expectStatus(refused, 400);
      expect(errorCodeOf(refused)).toBe(code);
    }
    await setting(workspaceId, 'minPinLength', '6');
    const short = await callAs(manager, profilesApi.collectionHandler, {
      method: 'POST',
      query,
      body: { displayName: 'X', color: STATION_COLORS.red, pin: '13579' },
    });
    expect(errorCodeOf(short)).toBe('PIN_TOO_SHORT');
    expect(
      errorCodeOf(await callAs(manager, profilesApi.resetPinHandler, { method: 'POST', query: { ...query, profileId: profile.id }, body: { pin: '1234' } })),
    ).toBe('PIN_TOO_SHORT');

    const list = dataOf<ProfileDto[]>(await callAs(manager, profilesApi.collectionHandler, { method: 'GET', query }));
    expect(list.map((entry) => entry.displayName)).toEqual(['Anna K.']);
    expect(JSON.stringify(list)).not.toMatch(/pinHash|\$2[aby]\$/);
    // API keys need the new scopes; USER sessions are refused.
    const owner = roleUser(a, 'OWNER');
    const readKey = await seedApiKey(workspaceId, owner.user.id, ['PROFILES_READ']);
    expectStatus(await callAs({ apiKeyJwt: readKey.jwt }, profilesApi.collectionHandler, { method: 'GET', query }), 200);
    expectStatus(
      await callAs({ apiKeyJwt: readKey.jwt }, profilesApi.collectionHandler, {
        method: 'POST',
        query,
        body: { displayName: 'Y', color: STATION_COLORS.red, pin: '135791' },
      }),
      403,
    );
    expectStatus(await callAs(roleUser(a, 'USER'), profilesApi.collectionHandler, { method: 'GET', query }), 403);
  });

  it(`keeps at most ${MAX_PROFILES} profiles that are not archived`, async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const { pinHash } = await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: (await seedProfile(workspaceId)).id }, select: { pinHash: true } });
    await prisma.workspaceProfile.createMany({
      data: Array.from({ length: MAX_PROFILES - 1 }, (_, index) => ({ workspaceId, displayName: `P${index}`, color: STATION_COLORS.red, pinHash })),
    });
    const body = { displayName: 'Zu viel', color: STATION_COLORS.red, pin: '1357' };
    const refused = await callAs(manager, profilesApi.collectionHandler, { method: 'POST', query: { workspaceId }, body });
    expectStatus(refused, 409);
    expect(errorCodeOf(refused)).toBe('PROFILE_LIMIT_REACHED');
    // Archived profiles do not count.
    const archived = await prisma.workspaceProfile.findFirstOrThrow({ where: { workspaceId, displayName: 'P0' } });
    await callAs(manager, profilesApi.itemHandler, { method: 'DELETE', query: { workspaceId, profileId: archived.id } });
    expectStatus(await callAs(manager, profilesApi.collectionHandler, { method: 'POST', query: { workspaceId }, body }), 200);
  });

  it('members keep their own profile; managers see it read-only with its member and may only unlock it', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const user = roleUser(a, 'USER');
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);

    expect(dataOf<OwnProfileDto>(await callAs(user, profilesApi.ownProfileHandler, { method: 'GET', query }))).toEqual({ profile: null, minPinLength: 4 });
    const withoutPin = await callAs(user, profilesApi.ownProfileHandler, { method: 'PUT', query, body: { displayName: 'Uli', color: STATION_COLORS.teal } });
    expect(errorCodeOf(withoutPin)).toBe('PIN_REQUIRED');
    const created = await callAs(user, profilesApi.ownProfileHandler, {
      method: 'PUT',
      query,
      body: { displayName: 'Uli', color: STATION_COLORS.teal, pin: '8642' },
    });
    const own = dataOf<OwnProfileDto>(created).profile!;
    expect(own).toMatchObject({ displayName: 'Uli', color: STATION_COLORS.teal, archived: false });
    expect(await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: own.id } })).toMatchObject({ isMemberProfile: true, linkedUserId: user.user.id });

    const listed = dataOf<ProfileDto[]>(await callAs(manager, profilesApi.collectionHandler, { method: 'GET', query }));
    expect(listed).toEqual([expect.objectContaining({ id: own.id, kind: 'member', member: { id: user.user.id, name: user.user.name } })]);
    expect(JSON.stringify(listed)).not.toContain(user.user.email!);
    for (const [handler, method, body] of [
      [profilesApi.itemHandler, 'PATCH', { displayName: 'Hacked' }],
      [profilesApi.itemHandler, 'DELETE', undefined],
      [profilesApi.resetPinHandler, 'POST', { pin: '1111' }],
    ] as const) {
      const refused = await callAs(manager, handler, { method, query: { ...query, profileId: own.id }, body });
      expect(errorCodeOf(refused)).toBe('PROFILE_MANAGED_BY_MEMBER');
    }
    expectStatus(await callAs(manager, profilesApi.unlockHandler, { method: 'POST', query: { ...query, profileId: own.id } }), 200);

    // A new PIN ends the sessions of the profile; removing archives it, a PIN restores it.
    const token = await signedIn(device, own.id, '8642');
    await callAs(user, profilesApi.ownProfileHandler, { method: 'PUT', query, body: { displayName: 'Uli', color: STATION_COLORS.teal, pin: '97531' } });
    await expectDeleted(token);
    const second = await signedIn(device, own.id, '97531');
    expect(dataOf(await callAs(user, profilesApi.ownProfileHandler, { method: 'DELETE', query }))).toEqual({ count: 1 });
    await expectDeleted(second);
    expect(dataOf<OwnProfileDto>(await callAs(user, profilesApi.ownProfileHandler, { method: 'GET', query })).profile).toMatchObject({ archived: true });
    expect(
      errorCodeOf(await callAs(user, profilesApi.ownProfileHandler, { method: 'PUT', query, body: { displayName: 'Uli', color: STATION_COLORS.teal } })),
    ).toBe('PIN_REQUIRED');
    const restored = await callAs(user, profilesApi.ownProfileHandler, {
      method: 'PUT',
      query,
      body: { displayName: 'Uli', color: STATION_COLORS.teal, pin: '97531' },
    });
    expect(dataOf<OwnProfileDto>(restored).profile).toMatchObject({ id: own.id, archived: false });
  });

  it('the device defaults need ADMIN in a session; values are validated', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const query = { workspaceId };
    const put = (caller: Caller, setting: string, value: string) => callAs(caller, settingsHandler, { method: 'PUT', query, body: { setting, value } });

    const refused = await put(roleUser(a, 'MANAGER'), 'attributeProfiles', 'true');
    expectStatus(refused, 403);
    expectStatus(await put(roleUser(a, 'MANAGER'), 'timezone', 'Europe/Vienna'), 200);
    expectStatus(await put(roleUser(a, 'ADMIN'), 'attributeProfiles', 'true'), 200);
    expectStatus(await put('master', 'minPinLength', '5'), 200);
    const key = await seedApiKey(workspaceId, roleUser(a, 'OWNER').user.id, ['WORKSPACE_UPDATE']);
    expectStatus(await put({ apiKeyJwt: key.jwt }, 'deviceAutoLockSeconds', '900'), 200);
    for (const [setting, value] of [
      ['attributeProfiles', 'yes'],
      ['minPinLength', '3'],
      ['minPinLength', '9'],
      ['deviceAutoLockSeconds', '59'],
      ['deviceAutoLockSeconds', '3601'],
    ] as const) {
      expect(errorCodeOf(await put(roleUser(a, 'OWNER'), setting, value))).toBe('VALIDATION_ERROR');
    }
    expect(
      await prisma.workspaceSetting.findMany({
        where: { workspaceId, setting: { in: ['attributeProfiles', 'minPinLength', 'deviceAutoLockSeconds'] } },
        orderBy: { setting: 'asc' },
      }),
    ).toEqual([
      expect.objectContaining({ setting: 'attributeProfiles', value: 'true' }),
      expect.objectContaining({ setting: 'minPinLength', value: '5' }),
      expect.objectContaining({ setting: 'deviceAutoLockSeconds', value: '900' }),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Retention and live events
// ---------------------------------------------------------------------------

describe('retention of operator sessions', () => {
  it('while the bar attributes profiles: deletes sessions that started more than 90 days ago, at most hourly, after a sign-in', async () => {
    const { a } = await seedTenantPair();
    await setting(a.workspace.id, 'attributeProfiles', 'true');
    const device = await seedDevice(a.workspace.id);
    const anna = await seedProfile(a.workspace.id);
    const day = 24 * 60 * MINUTE;
    const old = await seedOperatorSession(device.id, anna.id, { startedAt: new Date(Date.now() - 91 * day) });
    const kept = await seedOperatorSession(device.id, anna.id, { startedAt: new Date(Date.now() - 89 * day) });

    await signedIn(device, anna.id);
    await expect(sessionRow(old)).rejects.toThrow();
    expect(await sessionRow(kept)).toBeTruthy();
    expect(await lastUsedAt(anna.id)).not.toBeNull();

    // Within the hour the next sign-in does not prune again.
    const another = await seedOperatorSession(device.id, anna.id, { startedAt: new Date(Date.now() - 100 * day) });
    await pruneOperatorSessionsPeriodically();
    expect(await sessionRow(another)).toBeTruthy();
    expect(await pruneOperatorSessions()).toBe(1);
  });

  it('without attribution keeps only active sessions: ended ones and those over without a request that noticed it go', async () => {
    const { a } = await seedTenantPair();
    const device = await seedDevice(a.workspace.id);
    const anna = await seedProfile(a.workspace.id);
    const ago = (ms: number) => new Date(Date.now() - ms);
    const active = await seedOperatorSession(device.id, anna.id, { lastActivityAt: ago(MINUTE) });
    // Left over from before the attribution was switched off, idle longer than any lock time, past the 12 hours.
    const ended = await seedOperatorSession(device.id, anna.id, { endedAt: ago(MINUTE), endReason: 'LOCK' });
    const idle = await seedOperatorSession(device.id, anna.id, { lastActivityAt: ago(MAX_AUTO_LOCK_SECONDS * 1000 + MINUTE) });
    const tooOld = await seedOperatorSession(device.id, anna.id, { startedAt: ago(OPERATOR_MAX_SESSION_MS + MINUTE), lastActivityAt: new Date() });
    // A last sign-in written by a sign-in that raced the switch.
    await prisma.workspaceProfile.update({ where: { id: anna.id }, data: { lastUsedAt: ago(MINUTE) } });

    expect(await pruneOperatorSessions()).toBe(3);
    expect((await sessionRow(active)).endedAt).toBeNull();
    for (const token of [ended, idle, tooOld]) await expectDeleted(token);
    expect(await lastUsedAt(anna.id)).toBeNull();
  });
});

describe('the `operator` event topic', () => {
  it('tells every stream of the device at once when its operator signs in, locks or loses its PIN', async () => {
    const { a } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const manager = roleUser(a, 'MANAGER');
    const device = await seedDevice(workspaceId);
    const other = await seedDevice(workspaceId);
    const anna = await seedProfile(workspaceId);
    const tabs = [openStream(deviceCookie(device.token), workspaceId), openStream(deviceCookie(device.token), workspaceId)];
    const otherStream = openStream(deviceCookie(other.token), workspaceId);
    const all = [...tabs, otherStream];
    try {
      await vi.waitFor(() => expect(all.every((stream) => stream.events('queue').length === 1)).toBe(true));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));

      const token = await signedIn(device, anna.id);
      await vi.waitFor(() => expect(tabs.every((stream) => stream.events('operator').length === 1)).toBe(true));
      expect(tabs[0]!.events('operator')).toEqual([{ deviceId: device.id }]);

      await lock(device.token, token);
      await vi.waitFor(() => expect(tabs.every((stream) => stream.events('operator').length === 2)).toBe(true));

      await signedIn(device, anna.id);
      await vi.waitFor(() => expect(tabs.every((stream) => stream.events('operator').length === 3)).toBe(true));
      await callAs(manager, profilesApi.resetPinHandler, { method: 'POST', query: { workspaceId, profileId: anna.id }, body: { pin: '5555' } });
      await vi.waitFor(() => expect(tabs.every((stream) => stream.events('operator').length >= 4)).toBe(true));

      // The streams belong to the device and stay open; another device only hears about changed profiles of the bar.
      expect(tabs.every((stream) => !stream.state.ended)).toBe(true);
      expect(otherStream.events('operator').length).toBeLessThan(tabs[0]!.events('operator').length);
    } finally {
      await Promise.all(all.map((stream) => stream.close()));
    }
  });

  it('tells every device of the bar at once when a device default changes; other bars hear nothing', async () => {
    const { a, b } = await seedTenantPair();
    const workspaceId = a.workspace.id;
    const put = (setting: string, value: string) =>
      callAs(roleUser(a, 'ADMIN'), settingsHandler, { method: 'PUT', query: { workspaceId }, body: { setting, value } });
    const tresen = await seedDevice(workspaceId);
    const kasse = await seedDevice(workspaceId);
    const elsewhere = await seedDevice(b.workspace.id);
    const token = await signedIn(tresen, (await seedProfile(workspaceId)).id);
    const devices = [openStream(operatorCookies(tresen.token, token), workspaceId), openStream(deviceCookie(kasse.token), workspaceId)];
    const otherBar = openStream(deviceCookie(elsewhere.token), b.workspace.id);
    const all = [...devices, otherBar];
    const counts = () => devices.map((stream) => stream.events('operator').length);
    try {
      await vi.waitFor(() => expect(all.every((stream) => stream.events('queue').length === 1)).toBe(true));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));

      expectStatus(await put('attributeProfiles', 'true'), 200);
      await vi.waitFor(() => expect(counts()).toEqual([1, 1]));
      expect(devices[1]!.events('operator')).toEqual([{ deviceId: kasse.id }]);
      // The reloaded device carries the new state.
      expect(dataOf<DeviceSessionDto>(await sessionOf(tresen.token, token)).operator).toMatchObject({ attributed: true });

      expectStatus(await put('deviceAutoLockSeconds', '600'), 200);
      expectStatus(await put('minPinLength', '6'), 200);
      await vi.waitFor(() => expect(counts()).toEqual([3, 3]));
      expect(dataOf<DeviceSessionDto>(await sessionOf(tresen.token, token)).operator).toMatchObject({ autoLockSeconds: 600 });

      // An unchanged value or another setting tells nobody (notifications arrive in commit order, so the next change
      // proves it).
      expectStatus(await put('minPinLength', '6'), 200);
      expectStatus(await put('timezone', 'Europe/Vienna'), 200);
      expectStatus(await put('attributeProfiles', 'false'), 200);
      await vi.waitFor(() => expect(counts().every((count) => count >= 4)).toBe(true));
      expect(counts()).toEqual([4, 4]);
      expect(otherBar.events('operator')).toEqual([]);
      expect(devices.every((stream) => !stream.state.ended)).toBe(true);
    } finally {
      await Promise.all(all.map((stream) => stream.close()));
    }
  });
});
