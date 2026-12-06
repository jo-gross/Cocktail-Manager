/**
 * Prisma → public DTO mapping for queue items. Keeps the /api/v1 contract clean:
 * no `workspaceId` (already implied by the path), a lean `cocktail` reference
 * ({ id, name }) instead of an embedded relation, an ISO `createdAt`, and origin /
 * "in progress by" as actors (name and colour, never an email).
 *
 * Bar devices appear as actors of kind `device` (names via lib/devices/names.ts), operator profiles as actors of kind
 * `profile` (only stored while the bar attributes profiles; names and colours via lib/profiles/names.ts); `stationId`
 * and the target device (`targetDevice`, id and name) are only present when set, so entries of bars without devices
 * and stations keep their exact shape.
 */
import type { CocktailQueue, CocktailRecipe, Prisma, User } from '@generated/prisma/client';
import type { QueueItemDto } from '@lib/schemas/queue';
import { deviceQueueActor, profileQueueActor, userQueueActor } from '@lib/queue/actors';
import { NO_DEVICE_NAMES, type DeviceNames } from '@lib/devices/names';
import { NO_PROFILES, type ProfileRefs } from '@lib/profiles/names';

/** Relations every queue read needs for {@link toQueueItemDto}. */
export const queueItemInclude = {
  cocktail: { select: { id: true, name: true } },
  createdByUser: { select: { id: true, name: true } },
  inProgressByUser: { select: { id: true, name: true } },
} satisfies Prisma.CocktailQueueInclude;

type ActorUser = Pick<User, 'id' | 'name'> | null;

type QueueActorIds = Pick<CocktailQueue, 'createdByDeviceId' | 'inProgressByDeviceId' | 'createdByProfileId' | 'inProgressByProfileId' | 'targetDeviceId'>;

type QueueItemWithRelations = Pick<CocktailQueue, 'id' | 'notes' | 'inProgress' | 'createdAt' | 'inProgressAt' | 'stationId'> &
  QueueActorIds & {
    cocktail: Pick<CocktailRecipe, 'id' | 'name'>;
    createdByUser: ActorUser;
    inProgressByUser: ActorUser;
  };

/** Device ids a set of queue rows refers to (origin, "in progress by" and target). */
export function queueDeviceIds(items: ReadonlyArray<Pick<CocktailQueue, 'createdByDeviceId' | 'inProgressByDeviceId' | 'targetDeviceId'>>): string[] {
  return items.flatMap((item) => [item.createdByDeviceId, item.inProgressByDeviceId, item.targetDeviceId]).filter((id): id is string => !!id);
}

/** Profile ids a set of queue rows refers to (origin and "in progress by"). */
export function queueProfileIds(items: ReadonlyArray<Pick<CocktailQueue, 'createdByProfileId' | 'inProgressByProfileId'>>): string[] {
  return items.flatMap((item) => [item.createdByProfileId, item.inProgressByProfileId]).filter((id): id is string => !!id);
}

/**
 * Device and profile names (and profile colours) shown for an entry, for the queue ETag (empty without devices and
 * profiles, so the ETag stays the same). The name of a target device comes last, only when the entry has one.
 */
export function queueActorNames(item: QueueActorIds, deviceNames: DeviceNames, profiles: ProfileRefs = NO_PROFILES): string[] {
  const devices = [item.createdByDeviceId, item.inProgressByDeviceId].flatMap((id) => (id ? [deviceNames.get(id) ?? ''] : []));
  const ofProfiles = [item.createdByProfileId, item.inProgressByProfileId].flatMap((id) => {
    const profile = id ? profiles.get(id) : undefined;
    return id ? [`${profile?.name ?? ''}|${profile?.color ?? ''}`] : [];
  });
  const target = item.targetDeviceId ? [`target|${deviceNames.get(item.targetDeviceId) ?? ''}`] : [];
  return [...devices, ...ofProfiles, ...target];
}

export function toQueueItemDto(item: QueueItemWithRelations, deviceNames: DeviceNames = NO_DEVICE_NAMES, profiles: ProfileRefs = NO_PROFILES): QueueItemDto {
  return {
    id: item.id,
    cocktail: { id: item.cocktail.id, name: item.cocktail.name },
    notes: item.notes,
    inProgress: item.inProgress,
    createdAt: item.createdAt.toISOString(),
    origin: profileQueueActor(item.createdByProfileId, profiles) ?? userQueueActor(item.createdByUser) ?? deviceQueueActor(item.createdByDeviceId, deviceNames),
    inProgressBy: item.inProgress
      ? (profileQueueActor(item.inProgressByProfileId, profiles) ??
        userQueueActor(item.inProgressByUser) ??
        deviceQueueActor(item.inProgressByDeviceId, deviceNames))
      : null,
    inProgressAt: item.inProgress && item.inProgressAt ? item.inProgressAt.toISOString() : null,
    ...(item.stationId ? { stationId: item.stationId } : {}),
    ...(item.targetDeviceId ? { targetDevice: { id: item.targetDeviceId, name: deviceNames.get(item.targetDeviceId) ?? '' } } : {}),
  };
}
