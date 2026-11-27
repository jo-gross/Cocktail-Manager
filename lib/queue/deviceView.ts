/**
 * The queue as a bar device receives it (server only; docs/DEVICES.md "Security notes"): a device never sees user ids.
 * Origins and "in progress by" of the kind `user` carry an opaque key per bar instead (`opaqueMemberKey`), so the
 * device still groups the entries of one person; the name and the badge colour stay as persons see them. A device's
 * "own" entries are those of the device or of its operator profile (`deviceQueueSelf`), so it never needs a user id.
 *
 * The device view has its own ETag (`…-d`), so a browser that is a person and a device in turn never revalidates one
 * view against the other.
 */
import { opaqueMemberKey } from '@lib/devices/secrets';
import type { QueueActorDto, QueueItemDto } from '@lib/schemas/queue';

function actorForDevice(workspaceId: string, actor: QueueActorDto | null): QueueActorDto | null {
  return actor?.kind === 'user' ? { ...actor, id: opaqueMemberKey(workspaceId, actor.id) } : actor;
}

export function queueItemForDevice(workspaceId: string, item: QueueItemDto): QueueItemDto {
  return { ...item, origin: actorForDevice(workspaceId, item.origin), inProgressBy: actorForDevice(workspaceId, item.inProgressBy) };
}

export function queueItemsForDevice(workspaceId: string, items: readonly QueueItemDto[]): QueueItemDto[] {
  return items.map((item) => queueItemForDevice(workspaceId, item));
}

/** The weak ETag of the device view of a queue snapshot (`W/"q-…"` → `W/"q-…-d"`). */
export function deviceQueueEtag(etag: string): string {
  return etag.endsWith('"') ? `${etag.slice(0, -1)}-d"` : `${etag}-d`;
}

export function queueSnapshotForDevice(workspaceId: string, snapshot: { items: QueueItemDto[]; etag: string }): { items: QueueItemDto[]; etag: string } {
  return { items: queueItemsForDevice(workspaceId, snapshot.items), etag: deviceQueueEtag(snapshot.etag) };
}
