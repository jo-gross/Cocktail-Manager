import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { Client } from 'pg';
import { DEFAULT_MAX_STREAMS, DEFAULT_MAX_STREAMS_PER_PRINCIPAL_TOTAL, streamLimitFromEnv, WorkspaceEventHub, type EventStreamSink } from '../hub';

/** Stand-in for a `pg` client: records queries, never touches a database. */
function fakeClientFactory() {
  const clients: Array<EventEmitter & { queries: string[]; ended: boolean }> = [];
  const createClient = () => {
    const client = Object.assign(new EventEmitter(), {
      queries: [] as string[],
      ended: false,
      connect: async () => undefined,
      query: async (sql: string) => {
        client.queries.push(sql);
        return { rows: [] };
      },
      end: async () => {
        client.ended = true;
      },
    });
    clients.push(client);
    return client as unknown as Client;
  };
  return { clients, createClient };
}

function sink(workspaceId: string, principalKey = 'user:a'): EventStreamSink & { chunks: string[] } {
  const chunks: string[] = [];
  return { workspaceId, principalKey, chunks, send: (chunk) => chunks.push(chunk) };
}

function setup(loader = vi.fn(async (workspaceId: string) => ({ workspaceId }))) {
  const { clients, createClient } = fakeClientFactory();
  const hub = new WorkspaceEventHub({ loaders: { queue: loader }, listener: { createClient } });
  return { hub, loader, clients };
}

describe('WorkspaceEventHub', () => {
  it('sends the current state to a new stream and listens only while streams are open', async () => {
    const { hub, loader, clients } = setup();
    const first = sink('w1');
    const registration = hub.register(first);
    expect(registration.ok).toBe(true);
    await hub.idle();
    await vi.waitFor(() => expect(hub.listener.listening).toBe(true));

    expect(first.chunks).toEqual(['event: queue\ndata: {"workspaceId":"w1"}\n\n']);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(clients[0].queries).toEqual(['LISTEN cm_events']);

    if (registration.ok) registration.unregister();
    await vi.waitFor(() => expect(clients[0].ended).toBe(true));
    expect(clients[0].queries).toEqual(['LISTEN cm_events', 'UNLISTEN cm_events']);
  });

  it('loads once per change and sends the same event to every stream of the workspace only', async () => {
    const { hub, loader } = setup();
    const a1 = sink('w1', 'user:a');
    const a2 = sink('w1', 'user:b');
    const other = sink('w2', 'user:a');
    for (const s of [a1, a2, other]) hub.register(s);
    await hub.idle();
    loader.mockClear();

    hub.handleNotification('{"workspaceId":"w1","topic":"queue"}');
    await hub.idle();

    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledWith('w1');
    expect(a1.chunks).toHaveLength(2);
    expect(a2.chunks).toHaveLength(2);
    expect(other.chunks).toHaveLength(1);
  });

  it('coalesces a burst of notifications into at most one more load', async () => {
    let release: () => void = () => undefined;
    const loader = vi.fn(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return {};
    });
    const { hub } = setup(loader);
    const stream = sink('w1');
    hub.register(stream);
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    release();
    await vi.waitFor(() => expect(stream.chunks).toHaveLength(1));
    loader.mockClear();

    hub.handleNotification('{"workspaceId":"w1","topic":"queue"}');
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 10; i++) hub.handleNotification('{"workspaceId":"w1","topic":"queue"}');
    release();
    await vi.waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
    release();
    await hub.idle();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(stream.chunks).toHaveLength(3);
  });

  it('ignores notifications of workspaces without streams and unknown payloads', async () => {
    const { hub, loader } = setup();
    hub.register(sink('w1'));
    await hub.idle();
    loader.mockClear();
    hub.handleNotification('{"workspaceId":"w9","topic":"queue"}');
    hub.handleNotification('{"workspaceId":"w1","topic":"later"}');
    hub.handleNotification('garbage');
    await hub.idle();
    expect(loader).not.toHaveBeenCalled();
  });

  it('limits open streams per principal and workspace', async () => {
    const { hub } = setup();
    hub.configure({ maxStreamsPerPrincipal: 2 });
    expect(hub.register(sink('w1', 'user:a')).ok).toBe(true);
    const second = hub.register(sink('w1', 'user:a'));
    expect(second.ok).toBe(true);
    expect(hub.register(sink('w1', 'user:a'))).toEqual({ ok: false, reason: 'TOO_MANY_STREAMS' });
    expect(hub.register(sink('w1', 'user:b')).ok).toBe(true);
    expect(hub.register(sink('w2', 'user:a')).ok).toBe(true);
    if (second.ok) second.unregister();
    expect(hub.register(sink('w1', 'user:a')).ok).toBe(true);
    await hub.idle();
  });

  it('limits open streams per principal across all workspaces', async () => {
    const { hub } = setup();
    hub.configure({ maxStreamsPerPrincipalTotal: 3 });
    const first = hub.register(sink('w1', 'user:a'));
    expect(hub.register(sink('w2', 'user:a')).ok).toBe(true);
    expect(hub.register(sink('w3', 'user:a')).ok).toBe(true);
    expect(hub.register(sink('w4', 'user:a'))).toEqual({ ok: false, reason: 'TOO_MANY_STREAMS' });
    // Other principals are not affected, and a closed stream makes room again.
    expect(hub.register(sink('w4', 'device:d')).ok).toBe(true);
    if (first.ok) first.unregister();
    expect(hub.register(sink('w4', 'user:a')).ok).toBe(true);
    expect(hub.streamCount()).toBe(4);
    await hub.idle();
  });

  it('limits the open streams of the process', async () => {
    const { hub } = setup();
    hub.configure({ maxStreams: 2 });
    const first = hub.register(sink('w1', 'user:a'));
    expect(hub.register(sink('w2', 'user:b')).ok).toBe(true);
    expect(hub.register(sink('w3', 'user:c'))).toEqual({ ok: false, reason: 'STREAM_CAPACITY_REACHED' });
    if (first.ok) {
      first.unregister();
      first.unregister();
    }
    expect(hub.streamCount()).toBe(1);
    expect(hub.register(sink('w3', 'user:c')).ok).toBe(true);
    await hub.idle();
  });

  it('reads the limits from the environment, with defaults for missing or invalid values', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(streamLimitFromEnv('EVENT_STREAMS_MAX', DEFAULT_MAX_STREAMS, {})).toBe(2000);
    expect(streamLimitFromEnv('EVENT_STREAMS_PER_PRINCIPAL', DEFAULT_MAX_STREAMS_PER_PRINCIPAL_TOTAL, {})).toBe(20);
    expect(streamLimitFromEnv('EVENT_STREAMS_MAX', 2000, { EVENT_STREAMS_MAX: ' 500 ' })).toBe(500);
    for (const value of ['0', '-1', 'many', '1.5']) expect(streamLimitFromEnv('EVENT_STREAMS_MAX', 2000, { EVENT_STREAMS_MAX: value }), value).toBe(2000);
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it('sends bar devices the device view of a state, from the same load', async () => {
    const loader = vi.fn(async () => ({ who: 'user:u1' }));
    const { clients, createClient } = fakeClientFactory();
    void clients;
    const hub = new WorkspaceEventHub({
      loaders: { queue: loader },
      deviceViews: { queue: (_workspaceId: string, data: { who: string }) => ({ who: data.who === 'user:u1' ? 'm_opaque' : data.who }) },
      listener: { createClient },
    });
    const person = sink('w1', 'user:a');
    const device = { ...sink('w1', 'device:d'), deviceId: 'd' };
    hub.register(person);
    hub.register(device);
    await hub.idle();
    loader.mockClear();
    hub.broadcast('w1', 'queue');
    await hub.idle();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(person.chunks.at(-1)).toContain('user:u1');
    expect(device.chunks.at(-1)).toContain('m_opaque');
    expect(device.chunks.join('')).not.toContain('user:u1');
  });

  it('reloads every open workspace after the listener reconnected', async () => {
    const { hub, loader, clients } = setup();
    hub.configure({});
    const stream = sink('w1');
    hub.register(stream);
    await vi.waitFor(() => expect(hub.listener.listening).toBe(true));
    await hub.idle();
    loader.mockClear();

    vi.useFakeTimers();
    try {
      clients[0].emit('error', new Error('connection reset'));
      await vi.advanceTimersByTimeAsync(1_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => expect(clients).toHaveLength(2));
    await vi.waitFor(() => expect(loader).toHaveBeenCalledWith('w1'));
    await hub.idle();
    expect(stream.chunks).toHaveLength(2);
  });
});
