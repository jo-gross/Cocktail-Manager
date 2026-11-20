/**
 * Prisma → public DTO mapping for queue items. Keeps the /api/v1 contract clean:
 * no `workspaceId` (already implied by the path), a lean `cocktail` reference
 * ({ id, name }) instead of an embedded relation, an ISO `createdAt`, and origin /
 * "in progress by" as actors (name and colour, never an email).
 */
import type { CocktailQueue, CocktailRecipe, Prisma, User } from '@generated/prisma/client';
import type { QueueItemDto } from '@lib/schemas/queue';
import { userQueueActor } from '@lib/queue/actors';

/** Relations every queue read needs for {@link toQueueItemDto}. */
export const queueItemInclude = {
  cocktail: { select: { id: true, name: true } },
  createdByUser: { select: { id: true, name: true } },
  inProgressByUser: { select: { id: true, name: true } },
} satisfies Prisma.CocktailQueueInclude;

type ActorUser = Pick<User, 'id' | 'name'> | null;

type QueueItemWithRelations = Pick<CocktailQueue, 'id' | 'notes' | 'inProgress' | 'createdAt' | 'inProgressAt'> & {
  cocktail: Pick<CocktailRecipe, 'id' | 'name'>;
  createdByUser: ActorUser;
  inProgressByUser: ActorUser;
};

export function toQueueItemDto(item: QueueItemWithRelations): QueueItemDto {
  return {
    id: item.id,
    cocktail: { id: item.cocktail.id, name: item.cocktail.name },
    notes: item.notes,
    inProgress: item.inProgress,
    createdAt: item.createdAt.toISOString(),
    origin: userQueueActor(item.createdByUser),
    inProgressBy: item.inProgress ? userQueueActor(item.inProgressByUser) : null,
    inProgressAt: item.inProgress && item.inProgressAt ? item.inProgressAt.toISOString() : null,
  };
}
