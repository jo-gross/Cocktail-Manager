/**
 * Prisma → public DTO mapping for cocktail statistics. Keeps the /api/v1 contract
 * clean: ISO timestamps, no `workspaceId`/raw FKs (`cocktailId`/`userId`/…), and
 * the cocktail/card/user relations flattened to slim `{ id, name }` refs. A booking
 * of a bar device carries `device` (names via lib/devices/names.ts), one of an
 * operator profile `profile` (only stored while the bar attributes profiles); other
 * bookings keep their exact shape.
 */
import type { CocktailCard, CocktailRecipe, CocktailStatisticItem, User } from '@generated/prisma/client';
import type { CocktailStatisticItemDto, OwnBookingDto } from '@lib/schemas/statistics';
import { NO_DEVICE_NAMES, type DeviceNames } from '@lib/devices/names';
import { NO_PROFILES, type ProfileRefs } from '@lib/profiles/names';

type CocktailStatisticItemWithRefs = Pick<CocktailStatisticItem, 'id' | 'date' | 'actionSource' | 'deviceId' | 'profileId'> & {
  cocktail: Pick<CocktailRecipe, 'id' | 'name'>;
  cocktailCard: Pick<CocktailCard, 'id' | 'name'> | null;
  user: Pick<User, 'id' | 'name'> | null;
};

export function toCocktailStatisticItemDto(
  item: CocktailStatisticItemWithRefs,
  deviceNames: DeviceNames = NO_DEVICE_NAMES,
  profiles: ProfileRefs = NO_PROFILES,
): CocktailStatisticItemDto {
  return {
    id: item.id,
    date: item.date.toISOString(),
    actionSource: item.actionSource,
    cocktail: { id: item.cocktail.id, name: item.cocktail.name },
    cocktailCard: item.cocktailCard ? { id: item.cocktailCard.id, name: item.cocktailCard.name } : null,
    user: item.user ? { id: item.user.id, name: item.user.name } : null,
    ...(item.deviceId ? { device: { id: item.deviceId, name: deviceNames.get(item.deviceId) ?? '' } } : {}),
    ...(item.profileId ? { profile: { id: item.profileId, name: profiles.get(item.profileId)?.name ?? '' } } : {}),
  };
}

export function toOwnBookingDto(item: Omit<CocktailStatisticItemWithRefs, 'user' | 'deviceId' | 'profileId'>): OwnBookingDto {
  return {
    id: item.id,
    date: item.date.toISOString(),
    actionSource: item.actionSource,
    cocktail: { id: item.cocktail.id, name: item.cocktail.name },
    cocktailCard: item.cocktailCard ? { id: item.cocktailCard.id, name: item.cocktailCard.name } : null,
  };
}
