/**
 * Queue origin, exact consumption, ETag and live events (device-access plan, stage 1).
 */
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';
import type { NextApiRequest, NextApiResponse } from 'next';
import prisma from '../../../../prisma/prisma';
import { addHandler, collectionHandler as queueHandler, itemHandler as queueItemHandler, removeHandler } from '@lib/api/v1/queue';
import { cocktailsAddHandler } from '@lib/api/v1/statistics';
import { workspaceEventsHandler } from '@lib/api/v1/events';
import { itemHandler as cocktailItemHandler } from '@lib/api/v1/cocktails';
import { itemHandler as workspaceItemHandler } from '@lib/api/v1/workspace';
import { loadQueueSnapshot } from '@lib/api/controllers/queue';
import { notifyWorkspaceEvent } from '@lib/events/notify';
import { WorkspaceEventHub, DEFAULT_HEARTBEAT_MS, DEFAULT_MAX_STREAMS_PER_PRINCIPAL, DEFAULT_RECHECK_MS } from '@lib/events/hub';
import { getWorkspaceEventHub } from '@lib/events/stream';
import { runTx } from '@lib/db/tx';
import { seedApiKey } from '@test/helpers/dbFixtures';
import { sessionCookie } from '@test/helpers/authFixtures';
import { callAs, dataOf, errorCodeOf, roleUser, seedTenantPair } from '@test/helpers/scenario';
import { seedContent, seedQueueItems } from '@test/helpers/fixtures/g3';
import type { QueueItemDto } from '@lib/schemas/queue';

async function setupPair() {
  const pair = await seedTenantPair();
  const contentA = await seedContent(pair.a.workspace.id);
  const contentB = await seedContent(pair.b.workspace.id);
  return { ...pair, contentA, contentB };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A raw LISTEN connection, like a second app process. */
async function listenRaw(): Promise<{ payloads: string[]; close: () => Promise<void> }> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  const payloads: string[] = [];
  client.on('notification', (message) => payloads.push(message.payload ?? ''));
  await client.connect();
  await client.query('LISTEN cm_events');
  return { payloads, close: () => client.end() };
}

/** Calls a streaming handler with a request/response pair that records written chunks and can be closed. */
function openStream(headers: Record<string, string>, workspaceId: string) {
  const req = Object.assign(new EventEmitter(), { method: 'GET', query: { workspaceId }, headers, body: undefined }) as unknown as NextApiRequest;
  const chunks: string[] = [];
  const state = { status: 200, headers: {} as Record<string, unknown>, headersSent: false, ended: false, json: undefined as unknown };
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, {
    get statusCode() {
      return state.status;
    },
    set statusCode(code: number) {
      state.status = code;
    },
    get headersSent() {
      return state.headersSent;
    },
    status(code: number) {
      state.status = code;
      return res;
    },
    setHeader(name: string, value: unknown) {
      state.headers[name.toLowerCase()] = value;
      return res;
    },
    getHeader: (name: string) => state.headers[name.toLowerCase()],
    removeHeader: (name: string) => delete state.headers[name.toLowerCase()],
    writeHead(code: number, values: Record<string, unknown>) {
      state.status = code;
      for (const [name, value] of Object.entries(values)) state.headers[name.toLowerCase()] = value;
      state.headersSent = true;
      return res;
    },
    flushHeaders() {
      state.headersSent = true;
    },
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    json(data: unknown) {
      state.json = data;
      state.headersSent = true;
      res.end();
      return res;
    },
    end() {
      if (state.ended) return res;
      state.ended = true;
      state.headersSent = true;
      emitter.emit('close');
      return res;
    },
  }) as unknown as NextApiResponse;

  const done = Promise.resolve(workspaceEventsHandler(req, res)).then(async () => {
    if (process.env.API_COVERAGE_FILE) {
      const { recordInvocation } = await import('@test/helpers/apiCoverage');
      await recordInvocation(workspaceEventsHandler, 'GET', state.status);
    }
  });
  const events = (name: string) =>
    chunks
      .join('')
      .split('\n\n')
      .filter((block) => block.startsWith(`event: ${name}\n`))
      .map((block) => JSON.parse(block.split('\ndata: ')[1]!));
  return {
    state,
    chunks,
    done,
    events,
    /** The client goes away. */
    close: async () => {
      emitter.emit('close');
      await done;
    },
  };
}

describe('queue origin and "in progress by"', () => {
  it('records the session user, the API key creator and no one for the master key', async () => {
    const { a, contentA } = await setupPair();
    const user = roleUser(a, 'USER');
    const admin = roleUser(a, 'ADMIN');
    const key = await seedApiKey(a.workspace.id, admin.user.id, ['QUEUE_CREATE']);
    const query = { workspaceId: a.workspace.id };
    const body = { cocktailId: contentA.cocktail.id };

    const bySession = dataOf<QueueItemDto[]>(await callAs(user, addHandler, { method: 'POST', query, body }))[0];
    const byKey = dataOf<QueueItemDto[]>(await callAs({ apiKeyJwt: key.jwt }, addHandler, { method: 'POST', query, body }))[0];
    const byMaster = dataOf<QueueItemDto[]>(await callAs('master', addHandler, { method: 'POST', query, body }))[0];

    expect(bySession.origin).toMatchObject({ kind: 'user', id: user.user.id, name: user.user.name });
    expect(bySession.origin?.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(byKey.origin).toMatchObject({ kind: 'user', id: admin.user.id });
    expect(byMaster.origin).toBeNull();
    expect(JSON.stringify([bySession, byKey])).not.toContain('@');

    const rows = await prisma.cocktailQueue.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((row) => row.createdByUserId)).toEqual([user.user.id, admin.user.id, null]);
  });

  it('sets "in progress by" with inProgress and clears it again; removed users leave null', async () => {
    const { a, contentA } = await setupPair();
    const [item] = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 1);
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id, queueItemId: item.id };

    const started = dataOf<QueueItemDto>(await callAs(manager, queueItemHandler, { method: 'PUT', query, body: { inProgress: true } }));
    expect(started.inProgressBy).toMatchObject({ kind: 'user', id: manager.user.id, name: manager.user.name });
    expect(started.inProgressAt).not.toBeNull();

    const stopped = dataOf<QueueItemDto>(await callAs(manager, queueItemHandler, { method: 'PUT', query, body: { inProgress: false } }));
    expect(stopped).toMatchObject({ inProgress: false, inProgressBy: null, inProgressAt: null });
    expect(await prisma.cocktailQueue.findUnique({ where: { id: item.id } })).toMatchObject({ inProgressByUserId: null, inProgressAt: null });

    const byMaster = dataOf<QueueItemDto>(await callAs('master', queueItemHandler, { method: 'PUT', query, body: { inProgress: true } }));
    expect(byMaster).toMatchObject({ inProgress: true, inProgressBy: null });

    await callAs(manager, queueItemHandler, { method: 'PUT', query, body: { inProgress: true } });
    await prisma.cocktailQueue.update({ where: { id: item.id }, data: { createdByUserId: manager.user.id } });
    await prisma.user.delete({ where: { id: manager.user.id } });
    const [after] = dataOf<QueueItemDto[]>(await callAs('master', queueHandler, { method: 'GET', query: { workspaceId: a.workspace.id } }));
    expect(after).toMatchObject({ id: item.id, origin: null, inProgress: true, inProgressBy: null });
  });

  it('lists the queue oldest first with a stable order', async () => {
    const { a, contentA } = await setupPair();
    const items = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 3);
    await prisma.cocktailQueue.update({ where: { id: items[0].id }, data: { createdAt: new Date(Date.now() + 60_000) } });
    const list = dataOf<QueueItemDto[]>(await callAs(roleUser(a, 'USER'), queueHandler, { method: 'GET', query: { workspaceId: a.workspace.id } }));
    expect(list.map((entry) => entry.id)).toEqual([items[1].id, items[2].id, items[0].id]);
  });
});

describe('exact consumption with queueItemId', () => {
  it('statistics add consumes exactly the given item, leaving an identical one of another user', async () => {
    const { a, contentA } = await setupPair();
    const [older, mine] = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 2);
    const result = await callAs(roleUser(a, 'USER'), cocktailsAddHandler, {
      method: 'POST',
      query: { workspaceId: a.workspace.id },
      body: { cocktailId: contentA.cocktail.id, actionSource: 'QUEUE', queueItemId: mine.id },
    });
    expect(result.status).toBe(200);
    expect((await prisma.cocktailQueue.findMany()).map((row) => row.id)).toEqual([older.id]);
    expect(await prisma.cocktailStatisticItem.count()).toBe(1);
  });

  it('queue remove consumes exactly the given item and returns it', async () => {
    const { a, contentA } = await setupPair();
    const [older, target] = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 2, 'no ice');
    const result = await callAs(roleUser(a, 'USER'), removeHandler, {
      method: 'POST',
      query: { workspaceId: a.workspace.id },
      // `notes` does not matter when the id is given.
      body: { cocktailId: contentA.cocktail.id, notes: 'something else', queueItemId: target.id },
    });
    expect(result.status).toBe(200);
    expect(dataOf<QueueItemDto>(result)).toMatchObject({ id: target.id, notes: 'no ice', cocktail: { id: contentA.cocktail.id } });
    expect((await prisma.cocktailQueue.findMany()).map((row) => row.id)).toEqual([older.id]);
  });

  it('answers 404 for gone items and items of another workspace, 409 for another cocktail, and writes nothing', async () => {
    const { a, b, contentA, contentB } = await setupPair();
    const [itemA] = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 1);
    const [itemB] = await seedQueueItems(b.workspace.id, contentB.cocktail.id, 1);
    const otherCocktail = await seedContent(a.workspace.id);
    const user = roleUser(a, 'USER');
    const query = { workspaceId: a.workspace.id };

    for (const handler of [cocktailsAddHandler, removeHandler]) {
      const gone = await callAs(user, handler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id, queueItemId: 'does-not-exist' } });
      expect(gone.status).toBe(404);
      const foreign = await callAs(user, handler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id, queueItemId: itemB.id } });
      expect(foreign.status).toBe(404);
      const mismatch = await callAs(user, handler, { method: 'POST', query, body: { cocktailId: otherCocktail.cocktail.id, queueItemId: itemA.id } });
      expect(mismatch.status).toBe(409);
      expect(errorCodeOf(mismatch)).toBe('QUEUE_ITEM_MISMATCH');
    }

    expect(await prisma.cocktailStatisticItem.count()).toBe(0);
    expect((await prisma.cocktailQueue.findMany({ orderBy: { id: 'asc' } })).map((row) => row.id).sort()).toEqual([itemA.id, itemB.id].sort());
  });

  it('a concurrent "done" on the same item succeeds exactly once', async () => {
    const { a, contentA } = await setupPair();
    const [item, other] = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 2);

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        callAs(roleUser(a, index % 2 ? 'USER' : 'MANAGER'), cocktailsAddHandler, {
          method: 'POST',
          query: { workspaceId: a.workspace.id },
          body: { cocktailId: contentA.cocktail.id, actionSource: 'QUEUE', queueItemId: item.id },
        }),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 404, 404, 404, 404, 404]);
    expect(await prisma.cocktailStatisticItem.count()).toBe(1);
    expect((await prisma.cocktailQueue.findMany()).map((row) => row.id)).toEqual([other.id]);
  });

  it('keeps the behaviour without queueItemId: oldest item, notes matching, ambiguity', async () => {
    const { a, contentA } = await setupPair();
    const [oldest] = await seedQueueItems(a.workspace.id, contentA.cocktail.id, 2);
    const user = roleUser(a, 'USER');
    const query = { workspaceId: a.workspace.id };

    const done = await callAs(user, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id } });
    expect(done.status).toBe(200);
    expect(await prisma.cocktailQueue.findUnique({ where: { id: oldest.id } })).toBeNull();

    await seedQueueItems(a.workspace.id, contentA.cocktail.id, 1, 'extra lime');
    const ambiguous = await callAs(user, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id } });
    expect(errorCodeOf(ambiguous)).toBe('STATISTIC_QUEUE_AMBIGUOUS');

    const removed = await callAs(user, removeHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id, notes: 'extra lime' } });
    expect(dataOf<QueueItemDto>(removed)).toMatchObject({ notes: 'extra lime', origin: null });
    expect(await prisma.cocktailQueue.count()).toBe(1);
  });
});

describe('GET /queue ETag', () => {
  it('answers 304 without a body while nothing changed', async () => {
    const { a, contentA } = await setupPair();
    await seedQueueItems(a.workspace.id, contentA.cocktail.id, 2);
    const user = roleUser(a, 'USER');
    const query = { workspaceId: a.workspace.id };

    const first = await callAs(user, queueHandler, { method: 'GET', query });
    const etag = first.headers.ETag as string;
    expect(first.status).toBe(200);
    expect(etag).toMatch(/^W\/"q-2-/);
    expect(dataOf<QueueItemDto[]>(first)).toHaveLength(2);

    const unchanged = await callAs(user, queueHandler, { method: 'GET', query, headers: { 'if-none-match': etag } });
    expect(unchanged.status).toBe(304);
    expect(unchanged.json).toBeUndefined();
    expect(unchanged.body).toBeUndefined();
    expect(unchanged.headers.ETag).toBe(etag);

    const [item] = await prisma.cocktailQueue.findMany();
    await callAs(user, queueItemHandler, { method: 'PUT', query: { ...query, queueItemId: item.id }, body: { inProgress: true } });
    const changed = await callAs(user, queueHandler, { method: 'GET', query, headers: { 'if-none-match': etag } });
    expect(changed.status).toBe(200);
    expect(changed.headers.ETag).not.toBe(etag);
    expect((await loadQueueSnapshot(a.workspace.id)).etag).toBe(changed.headers.ETag);
  });
});

describe('cm_events notifications', () => {
  it('are delivered only on commit and never after a rollback', async () => {
    const listener = await listenRaw();
    try {
      await runTx(async (tx) => {
        await notifyWorkspaceEvent(tx, 'ws-commit', 'queue');
        await sleep(300);
        expect(listener.payloads).toEqual([]);
      });
      await vi.waitFor(() => expect(listener.payloads).toEqual(['{"workspaceId":"ws-commit","topic":"queue"}']));

      await expect(
        runTx(async (tx) => {
          await notifyWorkspaceEvent(tx, 'ws-rollback', 'queue');
          throw new Error('rollback');
        }),
      ).rejects.toThrow('rollback');
      await sleep(300);
      expect(listener.payloads).toHaveLength(1);
    } finally {
      await listener.close();
    }
  });

  it('every queue write notifies its workspace, failed writes do not', async () => {
    const { a, contentA, contentB } = await setupPair();
    const listener = await listenRaw();
    const user = roleUser(a, 'USER');
    const query = { workspaceId: a.workspace.id };
    try {
      const [added] = dataOf<QueueItemDto[]>(await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id, amount: 2 } }));
      await callAs(user, queueItemHandler, { method: 'PUT', query: { ...query, queueItemId: added.id }, body: { inProgress: true } });
      await callAs(user, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id, queueItemId: added.id } });
      await callAs(user, removeHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id } });
      await vi.waitFor(() => expect(listener.payloads).toHaveLength(4));

      // Rejected writes and a statistic without a queue item announce nothing.
      await callAs(user, addHandler, { method: 'POST', query, body: { cocktailId: contentB.cocktail.id } });
      await callAs(user, removeHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id } });
      await callAs(user, cocktailsAddHandler, { method: 'POST', query, body: { cocktailId: contentA.cocktail.id } });
      await sleep(300);
      expect(listener.payloads).toEqual(Array(4).fill(JSON.stringify({ workspaceId: a.workspace.id, topic: 'queue' })));
    } finally {
      await listener.close();
    }
  });

  it('indirect queue changes notify too: cocktail deletion and rename, workspace deletion', async () => {
    const { a, b, contentA, contentB } = await setupPair();
    await seedQueueItems(a.workspace.id, contentA.cocktail.id, 1);
    const listener = await listenRaw();
    const notified = (workspaceId: string) => JSON.stringify({ workspaceId, topic: 'queue' });
    const update = (name: string) =>
      callAs(roleUser(a, 'MANAGER'), cocktailItemHandler, {
        method: 'PUT',
        query: { workspaceId: a.workspace.id, cocktailId: contentA.cocktail.id },
        body: { name, glassId: contentA.glass.id, steps: [] },
      });
    try {
      // Same name: the queue does not change, no notification.
      expect((await update(contentA.cocktail.name)).status).toBe(200);
      await sleep(300);
      expect(listener.payloads).toEqual([]);

      expect((await update('Renamed Mojito')).status).toBe(200);
      await vi.waitFor(() => expect(listener.payloads).toEqual([notified(a.workspace.id)]));

      const deleted = await callAs(roleUser(a, 'OWNER'), cocktailItemHandler, {
        method: 'DELETE',
        query: { workspaceId: a.workspace.id, cocktailId: contentA.cocktail.id },
      });
      expect(deleted.status).toBe(200);
      expect(await prisma.cocktailQueue.count({ where: { workspaceId: a.workspace.id } })).toBe(0);
      await vi.waitFor(() => expect(listener.payloads).toHaveLength(2));

      await seedQueueItems(b.workspace.id, contentB.cocktail.id, 1);
      const removed = await callAs(roleUser(b, 'OWNER'), workspaceItemHandler, { method: 'DELETE', query: { workspaceId: b.workspace.id } });
      expect(removed.status).toBe(200);
      await vi.waitFor(() => expect(listener.payloads).toEqual([notified(a.workspace.id), notified(a.workspace.id), notified(b.workspace.id)]));
    } finally {
      await listener.close();
    }
  });

  it('fan out to the streams of two processes (two listening hubs)', async () => {
    const { a, b, contentA } = await setupPair();
    const hubs = [new WorkspaceEventHub({ loaders: { queue: loadQueueSnapshot } }), new WorkspaceEventHub({ loaders: { queue: loadQueueSnapshot } })];
    const received = hubs.map(() => [] as string[]);
    const otherWorkspace: string[] = [];
    const registrations = hubs.map((hub, index) =>
      hub.register({ workspaceId: a.workspace.id, principalKey: `user:${index}`, send: (chunk) => received[index].push(chunk) }),
    );
    registrations.push(hubs[0].register({ workspaceId: b.workspace.id, principalKey: 'user:b', send: (chunk) => otherWorkspace.push(chunk) }));
    try {
      await vi.waitFor(() => expect(hubs.every((hub) => hub.listener.listening)).toBe(true));
      await Promise.all(hubs.map((hub) => hub.idle()));
      expect(received.map((chunks) => chunks.length)).toEqual([1, 1]);

      const added = await callAs(roleUser(a, 'USER'), addHandler, {
        method: 'POST',
        query: { workspaceId: a.workspace.id },
        body: { cocktailId: contentA.cocktail.id },
      });
      const [item] = dataOf<QueueItemDto[]>(added);

      await vi.waitFor(() => expect(received.map((chunks) => chunks.length)).toEqual([2, 2]));
      for (const chunks of received) {
        const data = JSON.parse(chunks[1].split('\ndata: ')[1]!) as { items: QueueItemDto[]; etag: string };
        expect(chunks[1].startsWith('event: queue\n')).toBe(true);
        expect(data.items.map((entry) => entry.id)).toEqual([item.id]);
        expect(data.etag).toBe((await loadQueueSnapshot(a.workspace.id)).etag);
      }
      expect(otherWorkspace).toHaveLength(1);
    } finally {
      for (const registration of registrations) if (registration.ok) registration.unregister();
      await Promise.all(hubs.map((hub) => hub.listener.stop()));
    }
  });
});

describe('GET /events (stream)', () => {
  afterEach(() => {
    getWorkspaceEventHub().configure({
      maxStreamsPerPrincipal: DEFAULT_MAX_STREAMS_PER_PRINCIPAL,
      heartbeatMs: DEFAULT_HEARTBEAT_MS,
      recheckMs: DEFAULT_RECHECK_MS,
    });
  });

  it('streams the queue to members right away and after changes, with heartbeats and SSE headers', async () => {
    const { a, contentA } = await setupPair();
    getWorkspaceEventHub().configure({ heartbeatMs: 100 });
    const user = roleUser(a, 'USER');
    const stream = openStream(sessionCookie(user.sessionToken), a.workspace.id);
    try {
      await vi.waitFor(() => expect(stream.events('queue')).toHaveLength(1));
      expect(stream.state.status).toBe(200);
      expect(stream.state.headers).toMatchObject({
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
        connection: 'keep-alive',
      });
      expect(stream.events('queue')[0]).toMatchObject({ items: [] });

      await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(true));
      await callAs(user, addHandler, { method: 'POST', query: { workspaceId: a.workspace.id }, body: { cocktailId: contentA.cocktail.id } });
      await vi.waitFor(() => expect(stream.events('queue')).toHaveLength(2));
      expect(stream.events('queue')[1].items[0]).toMatchObject({ origin: { kind: 'user', id: user.user.id } });
      await vi.waitFor(() => expect(stream.chunks).toContain(': heartbeat\n\n'));
    } finally {
      await stream.close();
    }
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
    await vi.waitFor(() => expect(getWorkspaceEventHub().listener.listening).toBe(false));
  });

  it('refuses non-members and API keys', async () => {
    const { a, b } = await setupPair();
    const outsider = openStream(sessionCookie(roleUser(b, 'OWNER').sessionToken), a.workspace.id);
    await outsider.done;
    expect(outsider.state.status).toBe(403);

    const key = await seedApiKey(a.workspace.id, roleUser(a, 'OWNER').user.id, ['QUEUE_READ']);
    const byKey = openStream({ authorization: `Bearer ${key.jwt}` }, a.workspace.id);
    await byKey.done;
    expect(byKey.state.status).toBe(401);
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
  });

  it('closes the stream of a member who was removed', async () => {
    const { a } = await setupPair();
    getWorkspaceEventHub().configure({ recheckMs: 100 });
    const user = roleUser(a, 'USER');
    const stream = openStream(sessionCookie(user.sessionToken), a.workspace.id);
    await vi.waitFor(() => expect(stream.events('queue')).toHaveLength(1));
    await sleep(250);
    expect(stream.state.ended).toBe(false);

    await prisma.workspaceUser.deleteMany({ where: { workspaceId: a.workspace.id, userId: user.user.id } });
    await stream.done;
    expect(stream.state.ended).toBe(true);
    expect(stream.events('revoked')).toEqual([{ reason: 'ACCESS_REVOKED' }]);
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
  });

  it('allows at most 5 open streams per user and workspace', async () => {
    const { a } = await setupPair();
    const user = roleUser(a, 'USER');
    const other = roleUser(a, 'MANAGER');
    const streams = Array.from({ length: 5 }, () => openStream(sessionCookie(user.sessionToken), a.workspace.id));
    try {
      await vi.waitFor(() => expect(streams.every((stream) => stream.events('queue').length === 1)).toBe(true));
      const sixth = openStream(sessionCookie(user.sessionToken), a.workspace.id);
      await sixth.done;
      expect(sixth.state.status).toBe(429);
      expect((sixth.state.json as { error: { code: string } }).error.code).toBe('TOO_MANY_STREAMS');

      const otherUser = openStream(sessionCookie(other.sessionToken), a.workspace.id);
      streams.push(otherUser);
      await vi.waitFor(() => expect(otherUser.events('queue')).toHaveLength(1));

      await streams[0].close();
      const again = openStream(sessionCookie(user.sessionToken), a.workspace.id);
      streams.push(again);
      await vi.waitFor(() => expect(again.events('queue')).toHaveLength(1));
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
    expect(getWorkspaceEventHub().streamCount()).toBe(0);
  });
});
