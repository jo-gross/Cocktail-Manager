/**
 * Version-agnostic business logic for cocktail statistics (v1, core endpoints).
 * Returns clean public DTOs (lib/api/dto/statistics.ts) plus PaginationMeta
 * where paginated. Every path/body id is scoped to the caller's workspace.
 */
import prisma from '../../../prisma/prisma';
import { getEndOfDay, getStartOfDay } from '@lib/dateHelpers';
import { ApiError } from '@lib/http/ApiError';
import type { Actor } from '@lib/http/requestAuth';
import { assertIdsInWorkspace } from '@lib/api/scope';
import { runTx } from '@lib/db/tx';
import { consumeOldestQueueItem, consumeQueueItemById } from '@lib/api/controllers/queue';
import { notifyWorkspaceEvent } from '@lib/events/notify';
import { StatisticBadRequestMessage } from '../../../models/StatisticBadRequest';
import { toCocktailStatisticItemDto, toOwnBookingDto } from '@lib/api/dto/statistics';
import { loadDeviceNames } from '@lib/devices/names';
import { loadProfileRefs } from '@lib/profiles/names';
import { getBarDayRange } from '@lib/cards/activeCard';
import { createLog } from '@lib/auditLog';
import { currentAuditAttribution } from '@lib/devices/auditAttribution';
import { Prisma, WorkspaceSettingKey } from '@generated/prisma/client';
import type { User, Workspace } from '@generated/prisma/client';
import { MAX_OWN_BOOKINGS, type CocktailStatisticCreateInput, type CocktailStatisticItemDto, type OwnBookingDto } from '@lib/schemas/statistics';
import type { PaginationMeta } from '@lib/http/responses';

/** Slim relation include for the statistic-item DTO. */
const statisticItemInclude = {
  cocktail: { select: { id: true, name: true } },
  cocktailCard: { select: { id: true, name: true } },
  user: { select: { id: true, name: true } },
} satisfies Prisma.CocktailStatisticItemInclude;

/** Reads the workspace statisticDayStartTime setting (used to bound date filters). */
async function getDayStartTime(workspaceId: string): Promise<string | undefined> {
  const setting = await prisma.workspaceSetting.findUnique({
    where: {
      workspaceId_setting: { workspaceId, setting: WorkspaceSettingKey.statisticDayStartTime },
    },
  });
  return setting?.value || undefined;
}

function buildDateWhere(startDate: string | undefined, endDate: string | undefined, dayStartTime: string | undefined): Prisma.DateTimeFilter | undefined {
  if (!startDate && !endDate) return undefined;
  const dateFilter: Prisma.DateTimeFilter = {};
  if (startDate) dateFilter.gte = getStartOfDay(new Date(startDate), dayStartTime);
  if (endDate) dateFilter.lte = getEndOfDay(new Date(endDate), dayStartTime);
  return dateFilter;
}

export async function listCocktailStatistics(workspace: Workspace, opts: { startDate?: string; endDate?: string }): Promise<CocktailStatisticItemDto[]> {
  const dayStartTime = await getDayStartTime(workspace.id);

  const where: Prisma.CocktailStatisticItemWhereInput = { workspaceId: workspace.id };
  const dateFilter = buildDateWhere(opts.startDate, opts.endDate, dayStartTime);
  if (dateFilter) where.date = dateFilter;

  const items = await prisma.cocktailStatisticItem.findMany({ where, include: statisticItemInclude });
  const deviceNames = await loadDeviceNames(
    prisma,
    workspace.id,
    items.map((item) => item.deviceId),
  );
  const profiles = await loadProfileRefs(
    prisma,
    workspace.id,
    items.map((item) => item.profileId),
  );
  return items.map((item) => toCocktailStatisticItemDto(item, deviceNames, profiles));
}

export async function listStatisticLogs(
  workspace: Workspace,
  opts: { startDate?: string; endDate?: string; search?: string; page: number; limit: number },
): Promise<{ items: CocktailStatisticItemDto[]; pagination: PaginationMeta }> {
  const dayStartTime = await getDayStartTime(workspace.id);

  const where: Prisma.CocktailStatisticItemWhereInput = { workspaceId: workspace.id };
  const dateFilter = buildDateWhere(opts.startDate, opts.endDate, dayStartTime);
  if (dateFilter) where.date = dateFilter;

  const searchTerm = opts.search ? opts.search.trim().toLowerCase() : null;
  if (searchTerm) {
    where.OR = [
      { cocktail: { name: { contains: searchTerm, mode: 'insensitive' } } },
      { cocktailCard: { name: { contains: searchTerm, mode: 'insensitive' } } },
      { user: { name: { contains: searchTerm, mode: 'insensitive' } } },
      { device: { name: { contains: searchTerm, mode: 'insensitive' } } },
      { profile: { displayName: { contains: searchTerm, mode: 'insensitive' } } },
    ];
  }

  const skip = (opts.page - 1) * opts.limit;

  const [total, logs] = await Promise.all([
    prisma.cocktailStatisticItem.count({ where }),
    prisma.cocktailStatisticItem.findMany({
      where,
      include: statisticItemInclude,
      orderBy: { date: 'desc' },
      take: opts.limit,
      skip,
    }),
  ]);

  const deviceNames = await loadDeviceNames(
    prisma,
    workspace.id,
    logs.map((item) => item.deviceId),
  );
  const profiles = await loadProfileRefs(
    prisma,
    workspace.id,
    logs.map((item) => item.profileId),
  );
  const items = logs.map((item) => toCocktailStatisticItemDto(item, deviceNames, profiles));

  return {
    items,
    pagination: {
      total,
      list_total: items.length,
      page: opts.page,
      totalPages: Math.ceil(total / opts.limit),
    },
  };
}

/**
 * Records that a cocktail was made and, unless `ignoreQueue`, consumes the
 * matching queue item. Both happen in one transaction; the queue item is taken
 * with `SKIP LOCKED`, so two bartenders finishing the same cocktail each consume
 * a different item (or none when the queue ran empty) instead of failing.
 * With `queueItemId`, exactly that item is consumed (404 when gone, 409 when it
 * belongs to another cocktail) and nothing is recorded otherwise.
 */
export async function addCocktailStatistic(workspace: Workspace, actor: Actor, input: CocktailStatisticCreateInput): Promise<CocktailStatisticItemDto> {
  const { cocktailId, actionSource, notes, ignoreQueue, queueItemId } = input;
  const cardId = input.cocktailCardId && input.cocktailCardId !== 'search' ? input.cocktailCardId : null;

  const created = await runTx(async (tx) => {
    await assertIdsInWorkspace(tx, workspace.id, { cocktail: [cocktailId], card: [cardId] });

    let queueChanged = false;
    if (!ignoreQueue) {
      if (queueItemId) {
        await consumeQueueItemById(tx, workspace.id, queueItemId, cocktailId);
        queueChanged = true;
      } else if (notes) {
        queueChanged = (await consumeOldestQueueItem(tx, workspace.id, cocktailId, notes === '-' ? null : notes)) != null;
      } else {
        // Without notes only un-noted items may be consumed; if noted ones exist the caller must choose.
        const oldestEntries = await tx.cocktailQueue.groupBy({
          by: ['cocktailId', 'notes'],
          where: { workspaceId: workspace.id, cocktailId },
          _min: { createdAt: true, id: true },
          orderBy: { _min: { createdAt: 'asc' } },
        });
        if (oldestEntries.some((entry) => entry.notes != null)) {
          throw new ApiError(400, 'STATISTIC_QUEUE_AMBIGUOUS', StatisticBadRequestMessage, oldestEntries);
        }
        if (oldestEntries.length > 0) {
          queueChanged = (await consumeOldestQueueItem(tx, workspace.id, cocktailId, null)) != null;
        }
      }
    }
    if (queueChanged) await notifyWorkspaceEvent(tx, workspace.id, 'queue');

    const item = await tx.cocktailStatisticItem.create({
      data: {
        date: new Date(),
        workspaceId: workspace.id,
        // Who booked: the person (API keys as their creator), a bar device (with its operator's profile and the
        // profile's member only while the bar attributes profiles), nobody for the master key.
        userId: actor.userId,
        deviceId: actor.deviceId,
        profileId: actor.profileId ?? null,
        cocktailId,
        cocktailCardId: cardId,
        actionSource,
      },
      include: statisticItemInclude,
    });
    return { item, deviceNames: await loadDeviceNames(tx, workspace.id, [item.deviceId]), profiles: await loadProfileRefs(tx, workspace.id, [item.profileId]) };
  });

  return toCocktailStatisticItemDto(created.item, created.deviceNames, created.profiles);
}

/**
 * Bookings of the caller in the current bar day (newest first, at most `MAX_OWN_BOOKINGS`): a device's bookings, or a
 * person's own (API keys: their creator's). The master key has no own bookings.
 */
export async function listOwnBookings(workspace: Workspace, actor: Actor): Promise<OwnBookingDto[]> {
  const mine: Prisma.CocktailStatisticItemWhereInput | null = actor.deviceId ? { deviceId: actor.deviceId } : actor.userId ? { userId: actor.userId } : null;
  if (!mine) return [];

  const settings = await prisma.workspaceSetting.findMany({
    where: { workspaceId: workspace.id, setting: { in: [WorkspaceSettingKey.timezone, WorkspaceSettingKey.statisticDayStartTime] } },
  });
  const value = (key: WorkspaceSettingKey) => settings.find((setting) => setting.setting === key)?.value ?? null;
  const { start, end } = getBarDayRange(new Date(), {
    timezone: value(WorkspaceSettingKey.timezone),
    dayStartTime: value(WorkspaceSettingKey.statisticDayStartTime),
  });

  const items = await prisma.cocktailStatisticItem.findMany({
    where: { workspaceId: workspace.id, ...mine, date: { gte: start, lt: end } },
    include: { cocktail: { select: { id: true, name: true } }, cocktailCard: { select: { id: true, name: true } } },
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
    take: MAX_OWN_BOOKINGS,
  });
  return items.map(toOwnBookingDto);
}

/**
 * Deletes a booking. On a bar device (a MANAGER operator, "Heutige Buchungen") the deletion is audited like the
 * operator's content changes: the member, the device and, while the bar attributes profiles, the profile
 * (`lib/devices/auditAttribution.ts`). Deletions of persons, API keys and the master key stay unaudited, as before.
 */
export async function deleteCocktailStatistic(workspace: Workspace, user: User, cocktailStatisticId: string): Promise<{ count: number }> {
  const where = { id: cocktailStatisticId, workspaceId: workspace.id };
  if (!currentAuditAttribution()) {
    const { count } = await prisma.cocktailStatisticItem.deleteMany({ where });
    if (count === 0) throw new ApiError(404, 'NOT_FOUND', 'Cocktail statistic not found');
    return { count };
  }

  return runTx(async (tx) => {
    const booking = await tx.cocktailStatisticItem.findFirst({ where });
    const { count } = booking ? await tx.cocktailStatisticItem.deleteMany({ where }) : { count: 0 };
    if (!booking || count === 0) throw new ApiError(404, 'NOT_FOUND', 'Cocktail statistic not found');
    await createLog(tx, workspace.id, user.id, 'CocktailStatisticItem', booking.id, 'DELETE', booking as unknown as Record<string, unknown>, null);
    return { count };
  });
}
