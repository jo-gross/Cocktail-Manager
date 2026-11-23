/**
 * Prisma → public DTO mapping for queue items. Keeps the /api/v1 contract clean:
 * no `workspaceId` (already implied by the path), a lean `cocktail` reference
 * ({ id, name }) instead of an embedded relation, an ISO `createdAt`, and origin /
 * "in progress by" as actors (name and colour, never an email).
 *
 * Bar devices appear as actors of kind `device` (names via lib/devices/names.ts); `stationId` is only present when
 * set, so entries of bars without devices and stations keep their exact shape.
 */
import type { CocktailQueue, CocktailRecipe, Prisma, User } from '@generated/prisma/client';
import type { QueueItemDto } from '@lib/schemas/queue';
import { deviceQueueActor, userQueueActor } from '@lib/queue/actors';
import { NO_DEVICE_NAMES, type DeviceNames } from '@lib/devices/names';

/** Relations every queue read needs for {@link toQueueItemDto}. */
export const queueItemInclude = {
  cocktail: { select: { id: true, name: true } },
  createdByUser: { select: { id: true, name: true } },
  inProgressByUser: { select: { id: true, name: true } },
} satisfies Prisma.CocktailQueueInclude;

type ActorUser = Pick<User, 'id' | 'name'> | null;

type QueueItemWithRelations = Pick<
  CocktailQueue,
  'id' | 'notes' | 'inProgress' | 'createdAt' | 'inProgressAt' | 'createdByDeviceId' | 'inProgressByDeviceId' | 'stationId'
> & {
  cocktail: Pick<CocktailRecipe, 'id' | 'name'>;
  createdByUser: ActorUser;
  inProgressByUser: ActorUser;
};

/** Device ids a set of queue rows refers to (origin and "in progress by"). */
export function queueDeviceIds(items: ReadonlyArray<Pick<CocktailQueue, 'createdByDeviceId' | 'inProgressByDeviceId'>>): string[] {
  return items.flatMap((item) => [item.createdByDeviceId, item.inProgressByDeviceId]).filter((id): id is string => !!id);
}

/** Device names shown for an entry, for the queue ETag (empty without devices, so the ETag stays the same). */
export function queueDeviceNames(item: Pick<CocktailQueue, 'createdByDeviceId' | 'inProgressByDeviceId'>, deviceNames: DeviceNames): string[] {
  return [item.createdByDeviceId, item.inProgressByDeviceId].flatMap((id) => (id ? [deviceNames.get(id) ?? ''] : []));
}

export function toQueueItemDto(item: QueueItemWithRelations, deviceNames: DeviceNames = NO_DEVICE_NAMES): QueueItemDto {
  return {
    id: item.id,
    cocktail: { id: item.cocktail.id, name: item.cocktail.name },
    notes: item.notes,
    inProgress: item.inProgress,
    createdAt: item.createdAt.toISOString(),
    origin: userQueueActor(item.createdByUser) ?? deviceQueueActor(item.createdByDeviceId, deviceNames),
    inProgressBy: item.inProgress ? (userQueueActor(item.inProgressByUser) ?? deviceQueueActor(item.inProgressByDeviceId, deviceNames)) : null,
    inProgressAt: item.inProgress && item.inProgressAt ? item.inProgressAt.toISOString() : null,
    ...(item.stationId ? { stationId: item.stationId } : {}),
  };
}
