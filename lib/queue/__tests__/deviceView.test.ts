/**
 * The queue as bar devices receive it: no user ids, an opaque key per bar instead (stable for grouping), the same
 * names and colours, and an ETag of its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceQueueEtag, queueItemForDevice, queueSnapshotForDevice } from '../deviceView';
import { queueActorColor, queueActorKey } from '../actors';
import type { QueueItemDto } from '@lib/schemas/queue';

const user = (id: string) => ({ kind: 'user' as const, id, name: `User ${id}`, color: queueActorColor('user', id) });
const item = (id: string, origin: QueueItemDto['origin'], inProgressBy: QueueItemDto['inProgressBy'] = null): QueueItemDto => ({
  id,
  cocktail: { id: 'c1', name: 'Mojito' },
  notes: null,
  inProgress: inProgressBy !== null,
  createdAt: '2026-11-27T18:00:00.000Z',
  origin,
  inProgressBy,
  inProgressAt: inProgressBy ? '2026-11-27T18:01:00.000Z' : null,
});

beforeEach(() => vi.stubEnv('BETTER_AUTH_SECRET', 'unit-test-secret'));
afterEach(() => vi.unstubAllEnvs());

describe('queue device view', () => {
  it('replaces user ids in origin and "in progress by" with an opaque key, keeping name and colour', () => {
    const viewed = queueItemForDevice('w1', item('q1', user('u1'), user('u2')));
    expect(JSON.stringify(viewed)).not.toMatch(/"u1"|"u2"/);
    expect(viewed.origin).toMatchObject({ kind: 'user', name: 'User u1', color: queueActorColor('user', 'u1') });
    expect(viewed.origin!.id).toMatch(/^m_[A-Za-z0-9_-]{22}$/);
    expect(viewed.inProgressBy!.id).not.toBe(viewed.origin!.id);
  });

  it('is stable per bar, so the device groups the entries of one person, and differs between bars', () => {
    const [a, b] = queueSnapshotForDevice('w1', { items: [item('q1', user('u1')), item('q2', user('u1'))], etag: 'W/"q-2-x"' }).items;
    expect(queueActorKey(a!.origin)).toBe(queueActorKey(b!.origin));
    expect(queueItemForDevice('w2', item('q1', user('u1'))).origin!.id).not.toBe(a!.origin!.id);
  });

  it('leaves devices, profiles and unknown origins as they are', () => {
    const device = { kind: 'device' as const, id: 'd1', name: 'Tresen', color: '#000' };
    const profile = { kind: 'profile' as const, id: 'p1', name: 'Anna', color: '#111' };
    expect(queueItemForDevice('w1', item('q1', device, profile))).toEqual(item('q1', device, profile));
    expect(queueItemForDevice('w1', item('q2', null))).toEqual(item('q2', null));
  });

  it('has an ETag of its own', () => {
    expect(deviceQueueEtag('W/"q-2-abc"')).toBe('W/"q-2-abc-d"');
    expect(queueSnapshotForDevice('w1', { items: [], etag: 'W/"q-0-x"' }).etag).toBe('W/"q-0-x-d"');
  });
});
