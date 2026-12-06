/**
 * Order routing ("Für", docs/DEVICES.md): queue entries for a station, one bar device or no target; the refusals; the
 * default of devices without a target; the target list (`GET queue/targets`) per caller; revoked target devices; the
 * live stream of the target devices. Auth matrix and tenant isolation cover the operations generically.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../../../prisma/prisma';
import { addHandler, collectionHandler as queueHandler, itemHandler as queueItemHandler, removeHandler, targetsHandler } from '@lib/api/v1/queue';
import * as devicesApi from '@lib/api/v1/devices';
import { DEFAULT_HEARTBEAT_MS, DEFAULT_MAX_STREAMS_PER_PRINCIPAL, DEFAULT_RECHECK_MS } from '@lib/events/hub';
import { getWorkspaceEventHub } from '@lib/events/stream';
import type { QueueItemDto, QueueTargetsDto } from '@lib/schemas/queue';
import { seedApiKey } from '@test/helpers/dbFixtures';
import { deviceCookie, seedDevice } from '@test/helpers/devices';
import { seedOperatorSession, seedProfile } from '@test/helpers/profiles';
import { openStream } from '@test/helpers/eventStream';
import { seedContent } from '@test/helpers/fixtures/g3';
import type { HandlerResult } from '@test/helpers/invokeHandler';
import { callAs, dataOf, errorCodeOf, roleUser, seedTenantPair, type Caller } from '@test/helpers/scenario';

const DAY = 24 * 60 * 60 * 1000;

function expectStatus(result: HandlerResult, status: number) {
  expect(result.status, JSON.stringify(result.json)).toBe(status);
}

/** A bar with the stations Service and Tresen and the tablets of the user's example: Service, Tresen 1 and Tresen 2. */
async function seedBar() {
  const pair = await seedTenantPair();
  const workspaceId = pair.a.workspace.id;
  const { cocktail } = await seedContent(workspaceId);
  const service = await prisma.barStation.create({ data: { workspaceId, name: 'Service', color: '#e5484d', sortOrder: 0 } });
  const tresen = await prisma.barStation.create({ data: { workspaceId, name: 'Tresen', sortOrder: 1 } });
  const tablets = {
    service: await seedDevice(workspaceId, { name: 'Service', baseAccess: 'ORDER', stationIds: [service.id] }),
    tresen1: await seedDevice(workspaceId, { name: 'Tresen 1', stationIds: [tresen.id] }),
    tresen2: await seedDevice(workspaceId, { name: 'Tresen 2', stationIds: [tresen.id] }),
  };
  return { ...pair, workspaceId, query: { workspaceId }, cocktail, stations: { service, tresen }, tablets };
}

async function add(caller: Caller, workspaceId: string, body: Record<string, unknown>): Promise<HandlerResult> {
  return callAs(caller, addHandler, { method: 'POST', query: { workspaceId }, body });
}

function entryOf(result: HandlerResult): QueueItemDto {
  expectStatus(result, 200);
  return dataOf<QueueItemDto[]>(result)[0]!;
}

describe('queueing for a target', () => {
  it('records a station, a device or no target; the target device appears as id and name only when set', async () => {
    const { a, workspaceId, query, cocktail, stations, tablets } = await seedBar();
    const user = roleUser(a, 'USER');

    const forTresen = entryOf(await add(user, workspaceId, { cocktailId: cocktail.id, stationId: stations.tresen.id }));
    expect(forTresen.stationId).toBe(stations.tresen.id);
    expect(forTresen).not.toHaveProperty('targetDevice');

    const forTresen2 = entryOf(await add(user, workspaceId, { cocktailId: cocktail.id, targetDeviceId: tablets.tresen2.id, stationId: null }));
    expect(forTresen2.targetDevice).toEqual({ id: tablets.tresen2.id, name: 'Tresen 2' });
    expect(forTresen2).not.toHaveProperty('stationId');
    expect(await prisma.cocktailQueue.findUniqueOrThrow({ where: { id: forTresen2.id } })).toMatchObject({
      stationId: null,
      targetDeviceId: tablets.tresen2.id,
      createdByUserId: user.user.id,
    });

    // No target: omitted or null, the same for a person.
    for (const body of [{}, { stationId: null }, { stationId: null, targetDeviceId: null }]) {
      const entry = entryOf(await add(user, workspaceId, { cocktailId: cocktail.id, ...body }));
      expect(entry).not.toHaveProperty('stationId');
      expect(entry).not.toHaveProperty('targetDevice');
    }

    // Every queue answer names the target device: the list (also for a device), "in progress" and reject.
    const listed = dataOf<QueueItemDto[]>(await callAs({ deviceToken: tablets.tresen1.token }, queueHandler, { method: 'GET', query }));
    expect(listed.find((entry) => entry.id === forTresen2.id)!.targetDevice).toEqual({ id: tablets.tresen2.id, name: 'Tresen 2' });
    expect(listed.filter((entry) => entry.targetDevice)).toHaveLength(1);
    const started = await callAs({ deviceToken: tablets.tresen2.token }, queueItemHandler, {
      method: 'PUT',
      query: { ...query, queueItemId: forTresen2.id },
      body: { inProgress: true },
    });
    expect(dataOf<QueueItemDto>(started)).toMatchObject({ targetDevice: { id: tablets.tresen2.id, name: 'Tresen 2' }, inProgressBy: { kind: 'device' } });
    const rejected = await callAs(user, removeHandler, { method: 'POST', query, body: { cocktailId: cocktail.id, queueItemId: forTresen2.id } });
    expect(Object.keys(dataOf<QueueItemDto>(rejected).targetDevice!)).toEqual(['id', 'name']);
  });

  it('a device may send a target; without one it records its first station as before, with null none', async () => {
    const { workspaceId, cocktail, stations, tablets } = await seedBar();
    // `ORDER` is enough to queue for a target.
    const service = { deviceToken: tablets.service.token };

    expect(entryOf(await add(service, workspaceId, { cocktailId: cocktail.id })).stationId).toBe(stations.service.id);
    expect(entryOf(await add(service, workspaceId, { cocktailId: cocktail.id, stationId: stations.tresen.id })).stationId).toBe(stations.tresen.id);
    const forDevice = entryOf(await add(service, workspaceId, { cocktailId: cocktail.id, targetDeviceId: tablets.tresen2.id }));
    expect(forDevice).toMatchObject({
      origin: { kind: 'device', id: tablets.service.id, name: 'Service' },
      targetDevice: { id: tablets.tresen2.id, name: 'Tresen 2' },
    });
    expect(forDevice).not.toHaveProperty('stationId');
    for (const body of [{ stationId: null }, { targetDeviceId: null }, { stationId: null, targetDeviceId: null }]) {
      const entry = entryOf(await add(service, workspaceId, { cocktailId: cocktail.id, ...body }));
      expect(entry).not.toHaveProperty('stationId');
      expect(entry).not.toHaveProperty('targetDevice');
    }
    // Queueing for itself is allowed: the entry is its own.
    expect(entryOf(await add(service, workspaceId, { cocktailId: cocktail.id, targetDeviceId: tablets.service.id })).targetDevice).toEqual({
      id: tablets.service.id,
      name: 'Service',
    });
  });

  it('refuses both targets, ids of other workspaces and revoked or expired devices, and writes nothing', async () => {
    const { a, b, workspaceId, cocktail, stations, tablets } = await seedBar();
    const user = roleUser(a, 'USER');
    const foreignStation = await prisma.barStation.create({ data: { workspaceId: b.workspace.id, name: 'Fremd' } });
    const foreignDevice = await seedDevice(b.workspace.id, { name: 'Fremd' });
    const revoked = await seedDevice(workspaceId, { name: 'Alt', revokedAt: new Date() });
    const expired = await seedDevice(workspaceId, { name: 'Abgelaufen', pairedAt: new Date(Date.now() - 100 * DAY), expiresAt: new Date(Date.now() - DAY) });

    const both = await add(user, workspaceId, { cocktailId: cocktail.id, stationId: stations.tresen.id, targetDeviceId: tablets.tresen2.id });
    expectStatus(both, 400);
    expect(both.json).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(JSON.stringify(both.json)).toContain('Send at most one target');

    for (const [caller, body] of [
      [user, { stationId: foreignStation.id }],
      [user, { targetDeviceId: foreignDevice.id }],
      [user, { targetDeviceId: 'no-such-device' }],
      [{ deviceToken: tablets.service.token }, { stationId: foreignStation.id }],
      [{ deviceToken: tablets.service.token }, { targetDeviceId: foreignDevice.id }],
    ] as const) {
      const refused = await add(caller, workspaceId, { cocktailId: cocktail.id, ...body });
      expectStatus(refused, 400);
      expect(errorCodeOf(refused)).toBe('INVALID_REFERENCE');
      expect(JSON.stringify(refused.json)).not.toContain('Fremd');
    }

    for (const device of [revoked, expired]) {
      const refused = await add({ deviceToken: tablets.service.token }, workspaceId, { cocktailId: cocktail.id, targetDeviceId: device.id });
      expectStatus(refused, 400);
      expect(refused.json).toMatchObject({ error: { code: 'TARGET_DEVICE_INACTIVE', message: 'The target device is revoked or expired' } });
    }

    expect(await prisma.cocktailQueue.count()).toBe(0);
  });

  it('entries keep their target device after its revocation, with its name; renaming it changes the queue ETag', async () => {
    const { a, workspaceId, query, cocktail, tablets } = await seedBar();
    const manager = roleUser(a, 'MANAGER');
    const entry = entryOf(await add({ deviceToken: tablets.service.token }, workspaceId, { cocktailId: cocktail.id, targetDeviceId: tablets.tresen2.id }));

    const before = await callAs(manager, queueHandler, { method: 'GET', query });
    const etag = before.headers['ETag'] as string;
    const renamed = await callAs(manager, devicesApi.itemHandler, {
      method: 'PATCH',
      query: { ...query, deviceId: tablets.tresen2.id },
      body: { name: 'Tresen rechts' },
    });
    expectStatus(renamed, 200);
    const after = await callAs(manager, queueHandler, { method: 'GET', query, headers: { 'if-none-match': etag } });
    expectStatus(after, 200);
    expect(after.headers['ETag']).not.toBe(etag);
    expect(dataOf<QueueItemDto[]>(after)[0]!.targetDevice).toEqual({ id: tablets.tresen2.id, name: 'Tresen rechts' });

    expectStatus(await callAs(manager, devicesApi.itemHandler, { method: 'DELETE', query: { ...query, deviceId: tablets.tresen2.id } }), 200);
    const listed = dataOf<QueueItemDto[]>(await callAs(manager, queueHandler, { method: 'GET', query }));
    expect(listed.map((item) => [item.id, item.targetDevice])).toEqual([[entry.id, { id: tablets.tresen2.id, name: 'Tresen rechts' }]]);
    // It is no target for new entries any more.
    expect(dataOf<QueueTargetsDto>(await callAs(manager, targetsHandler, { method: 'GET', query })).devices.map((device) => device.name)).toEqual([
      'Service',
      'Tresen 1',
    ]);
  });
});

describe('GET queue/targets', () => {
  it('lists the stations in their order and the active devices by name, with id, name and colour only', async () => {
    const { a, b, workspaceId, query, stations, tablets } = await seedBar();
    await seedDevice(workspaceId, { name: 'Alt', revokedAt: new Date() });
    await seedDevice(workspaceId, { name: 'Abgelaufen', pairedAt: new Date(Date.now() - 100 * DAY), expiresAt: new Date(Date.now() - DAY) });
    await prisma.barStation.create({ data: { workspaceId: b.workspace.id, name: 'Fremd' } });
    await seedDevice(b.workspace.id, { name: 'Fremd' });

    const result = await callAs(roleUser(a, 'USER'), targetsHandler, { method: 'GET', query });
    expectStatus(result, 200);
    expect(dataOf<QueueTargetsDto>(result)).toEqual({
      stations: [
        { id: stations.service.id, name: 'Service', color: '#e5484d' },
        { id: stations.tresen.id, name: 'Tresen', color: null },
      ],
      devices: [
        { id: tablets.service.id, name: 'Service' },
        { id: tablets.tresen1.id, name: 'Tresen 1' },
        { id: tablets.tresen2.id, name: 'Tresen 2' },
      ],
    });
  });

  it('answers a bar without stations and devices with empty lists', async () => {
    const { a } = await seedTenantPair();
    const result = await callAs(roleUser(a, 'USER'), targetsHandler, { method: 'GET', query: { workspaceId: a.workspace.id } });
    expect(dataOf<QueueTargetsDto>(result)).toEqual({ stations: [], devices: [] });
  });

  it('answers members, keys with QUEUE_READ, the master key and devices from `order`; refuses everyone else', async () => {
    const { a, b, workspaceId, query, tablets } = await seedBar();
    const admin = roleUser(a, 'ADMIN');
    const reader = await seedApiKey(workspaceId, admin.user.id, ['QUEUE_READ']);
    const writer = await seedApiKey(workspaceId, admin.user.id, ['QUEUE_CREATE']);
    const staff = await seedProfile(workspaceId, { name: 'Mia' });
    const locked = await seedDevice(workspaceId, { name: 'Gesperrt', requireOperator: true });
    const viewer = await seedDevice(workspaceId, { name: 'Anzeige', baseAccess: 'VIEW' });
    const revoked = await seedDevice(workspaceId, { name: 'Alt', revokedAt: new Date() });
    const foreign = await seedDevice(b.workspace.id, { name: 'Fremd' });

    const answers: Array<[string, Caller, number]> = [
      ['USER session', roleUser(a, 'USER'), 200],
      ['API key with QUEUE_READ', { apiKeyJwt: reader.jwt }, 200],
      ['master key', 'master', 200],
      ['ORDER device', { deviceToken: tablets.service.token }, 200],
      ['BAR device', { deviceToken: tablets.tresen1.token }, 200],
      ['operator on a device that needs one', { deviceToken: locked.token, operatorToken: await seedOperatorSession(locked.id, staff.id) }, 200],
      ['API key without QUEUE_READ', { apiKeyJwt: writer.jwt }, 403],
      ['VIEW device', { deviceToken: viewer.token }, 403],
      ['device that needs an operator, without one', { deviceToken: locked.token }, 403],
      ['device of another bar', { deviceToken: foreign.token }, 403],
      ['member of another bar', roleUser(b, 'OWNER'), 403],
      ['revoked device', { deviceToken: revoked.token }, 401],
      ['anonymous', 'anonymous', 401],
    ];
    const failures: string[] = [];
    for (const [name, caller, status] of answers) {
      const result = await callAs(caller, targetsHandler, { method: 'GET', query });
      if (result.status !== status) failures.push(`${name}: ${result.status} ${JSON.stringify(result.json)}`);
      if (status === 200 && JSON.stringify(result.json).includes('Fremd')) failures.push(`${name}: lists data of another bar`);
    }
    expect(failures).toEqual([]);
    // A device learns nothing of the other devices but their names.
    const asDevice = await callAs({ deviceToken: tablets.service.token }, targetsHandler, { method: 'GET', query });
    for (const device of dataOf<QueueTargetsDto>(asDevice).devices) expect(Object.keys(device)).toEqual(['id', 'name']);
    expect(JSON.stringify(asDevice.json)).not.toMatch(/userAgent|expiresAt|stationIds|lastSeenAt/);
  });
});

describe('live', () => {
  afterEach(() => {
    getWorkspaceEventHub().configure({
      maxStreamsPerPrincipal: DEFAULT_MAX_STREAMS_PER_PRINCIPAL,
      heartbeatMs: DEFAULT_HEARTBEAT_MS,
      recheckMs: DEFAULT_RECHECK_MS,
    });
  });

  it('an entry for a station or a device reaches the open streams of the target devices at once', async () => {
    const { workspaceId, cocktail, stations, tablets } = await seedBar();
    const tresen1 = openStream(deviceCookie(tablets.tresen1.token), workspaceId);
    const tresen2 = openStream(deviceCookie(tablets.tresen2.token), workspaceId);
    const streams = [tresen1, tresen2];
    try {
      await vi.waitFor(() => expect(streams.every((stream) => stream.events('queue').length === 1)).toBe(true));
      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));

      entryOf(await add({ deviceToken: tablets.service.token }, workspaceId, { cocktailId: cocktail.id, stationId: stations.tresen.id }));
      await vi.waitFor(() => expect(streams.every((stream) => stream.events('queue').length === 2)).toBe(true));
      for (const stream of streams) expect(stream.events('queue')[1].items).toEqual([expect.objectContaining({ stationId: stations.tresen.id })]);

      entryOf(await add({ deviceToken: tablets.service.token }, workspaceId, { cocktailId: cocktail.id, targetDeviceId: tablets.tresen2.id }));
      await vi.waitFor(() => expect(streams.every((stream) => stream.events('queue').length === 3)).toBe(true));
      for (const stream of streams) {
        expect(stream.events('queue')[2].items[1]).toMatchObject({ targetDevice: { id: tablets.tresen2.id, name: 'Tresen 2' } });
      }
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
  });
});
