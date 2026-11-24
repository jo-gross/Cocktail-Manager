/**
 * Version-agnostic business logic for the queue (v1). Returns clean public DTOs
 * (lib/api/dto/queue.ts). Every path/body id is scoped to the caller's workspace.
 * Every write announces the change on `cm_events` in its transaction (live queue).
 * Origin and "in progress by" come from the caller (`Actor`), never from the body; the target ("Für": a station or a
 * bar device) from the body, else from the device.
 */
import prisma from '../../../prisma/prisma';
import { ApiError } from '@lib/http/ApiError';
import type { Actor, DevicePrincipal } from '@lib/http/requestAuth';
import { assertIdsInWorkspace } from '@lib/api/scope';
import { queueActorNames, queueDeviceIds, queueItemInclude, queueProfileIds, toQueueItemDto } from '@lib/api/dto/queue';
import { isDeviceActive } from '@lib/devices/deviceAuth';
import { loadDeviceNames } from '@lib/devices/names';
import { loadProfileRefs } from '@lib/profiles/names';
import { runTx, type Db, type Tx } from '@lib/db/tx';
import { notifyWorkspaceEvent } from '@lib/events/notify';
import { computeQueueEtag } from '@lib/queue/etag';
import type { Workspace } from '@generated/prisma/client';
import type { QueueAddInput, QueueItemDto, QueueRemoveInput, QueueTargetDeviceDto, QueueTargetsDto, QueueUpdateInput } from '@lib/schemas/queue';

/** Legacy notes normalization: empty/'-' → treated as no notes. */
function normalizeNotes(notes: string | null | undefined): string | undefined {
  return notes ? (notes.trim() == '' || notes.trim() == '-' ? undefined : notes.trim()) : undefined;
}

interface ConsumedQueueRow {
  id: string;
}

/**
 * Atomically deletes the oldest queue item of the cocktail whose notes equal
 * `notes` (`null` matches items without notes) and returns its id, or null when
 * there is none. `SKIP LOCKED` lets concurrent callers each consume a different
 * item instead of racing for the same row.
 */
export async function consumeOldestQueueItem(db: Db, workspaceId: string, cocktailId: string, notes: string | null): Promise<ConsumedQueueRow | null> {
  const rows = await db.$queryRaw<ConsumedQueueRow[]>`
    DELETE FROM "CocktailQueue"
    WHERE id = (
      SELECT id FROM "CocktailQueue"
      WHERE "workspaceId" = ${workspaceId} AND "cocktailId" = ${cocktailId} AND "notes" IS NOT DISTINCT FROM ${notes}::text
      ORDER BY "createdAt" ASC, id ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`;
  return rows[0] ?? null;
}

/**
 * Locks exactly the queue item `queueItemId` of the workspace for this transaction. Throws 404 when it is gone or
 * another transaction is consuming it right now (`SKIP LOCKED`: a concurrent "done" on one item succeeds once), and
 * 409 `QUEUE_ITEM_MISMATCH` when it belongs to another cocktail.
 */
async function lockQueueItem(tx: Tx, workspaceId: string, queueItemId: string, cocktailId: string): Promise<ConsumedQueueRow> {
  const [locked] = await tx.$queryRaw<Array<{ id: string; cocktailId: string }>>`
    SELECT id, "cocktailId" FROM "CocktailQueue"
    WHERE id = ${queueItemId} AND "workspaceId" = ${workspaceId}
    FOR UPDATE SKIP LOCKED`;
  if (!locked) throw new ApiError(404, 'NOT_FOUND', 'Queue item not found');
  if (locked.cocktailId !== cocktailId) throw new ApiError(409, 'QUEUE_ITEM_MISMATCH', 'The queue item belongs to another cocktail');
  return { id: locked.id };
}

/** Deletes exactly the queue item `queueItemId` of the workspace (inside a transaction); errors as {@link lockQueueItem}. */
export async function consumeQueueItemById(tx: Tx, workspaceId: string, queueItemId: string, cocktailId: string): Promise<ConsumedQueueRow> {
  const locked = await lockQueueItem(tx, workspaceId, queueItemId, cocktailId);
  await tx.$executeRaw`DELETE FROM "CocktailQueue" WHERE id = ${locked.id}`;
  return locked;
}

/** The queue of a workspace (oldest first) with its weak ETag; shared by `GET /queue` and the event stream. */
export async function loadQueueSnapshot(workspaceId: string): Promise<{ items: QueueItemDto[]; etag: string }> {
  const rows = await prisma.cocktailQueue.findMany({
    where: { workspaceId },
    include: queueItemInclude,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const deviceNames = await loadDeviceNames(prisma, workspaceId, queueDeviceIds(rows));
  const profiles = await loadProfileRefs(prisma, workspaceId, queueProfileIds(rows));
  const etag = computeQueueEtag(
    rows.map((row) => ({
      id: row.id,
      updatedAt: row.updatedAt,
      names: [row.cocktail.name, row.createdByUser?.name, row.inProgressByUser?.name, ...queueActorNames(row, deviceNames, profiles)],
    })),
  );
  return { items: rows.map((row) => toQueueItemDto(row, deviceNames, profiles)), etag };
}

export async function listQueue(workspace: Workspace): Promise<QueueItemDto[]> {
  return (await loadQueueSnapshot(workspace.id)).items;
}

/** Where new entries go ("Für"): a station, a bar device or neither, never both. */
interface QueueTarget {
  stationId: string | null;
  targetDevice: QueueTargetDeviceDto | null;
}

/**
 * Target of new entries: the station `stationId` or the bar device `targetDeviceId` of the body (both already proven to
 * belong to the workspace; a target device must also be neither revoked nor expired). Without either field a device
 * records its first station, as before targets existed, and a person or API key none; `null` means no target.
 */
async function queueTarget(workspace: Workspace, device: DevicePrincipal | null, input: QueueAddInput): Promise<QueueTarget> {
  if (input.targetDeviceId) {
    const target = await prisma.workspaceDevice.findFirstOrThrow({
      where: { id: input.targetDeviceId, workspaceId: workspace.id },
      select: { id: true, name: true, revokedAt: true, expiresAt: true },
    });
    if (!isDeviceActive(target)) throw new ApiError(400, 'TARGET_DEVICE_INACTIVE', 'The target device is revoked or expired');
    return { stationId: null, targetDevice: { id: target.id, name: target.name } };
  }
  if (input.stationId) return { stationId: input.stationId, targetDevice: null };
  if (device && input.stationId === undefined && input.targetDeviceId === undefined) return { stationId: device.stationIds[0] ?? null, targetDevice: null };
  return { stationId: null, targetDevice: null };
}

export async function addToQueue(workspace: Workspace, actor: Actor, device: DevicePrincipal | null, input: QueueAddInput): Promise<QueueItemDto[]> {
  await assertIdsInWorkspace(prisma, workspace.id, { cocktail: [input.cocktailId], station: [input.stationId], device: [input.targetDeviceId] });
  const { stationId, targetDevice } = await queueTarget(workspace, device, input);

  const notes = normalizeNotes(input.notes) ?? null;
  // API keys act as their creator, so their items are attributed to that person; devices as the device (and their
  // operator's profile while the bar attributes profiles); the master key stays null.
  const origin = { createdByUserId: actor.userId, createdByDeviceId: actor.deviceId, createdByProfileId: actor.profileId ?? null };
  const created = await runTx(async (tx) => {
    const rows = await tx.cocktailQueue.createManyAndReturn({
      data: Array.from({ length: input.amount ?? 1 }, () => ({
        workspaceId: workspace.id,
        cocktailId: input.cocktailId,
        notes,
        ...origin,
        stationId,
        targetDeviceId: targetDevice?.id ?? null,
      })),
      include: queueItemInclude,
    });
    await notifyWorkspaceEvent(tx, workspace.id, 'queue');
    return rows;
  });
  const deviceNames = new Map<string, string>();
  if (device) deviceNames.set(device.deviceId, device.name);
  if (targetDevice) deviceNames.set(targetDevice.id, targetDevice.name);
  const profiles = actor.profileId && device?.operator ? new Map([[actor.profileId, { name: device.operator.name, color: device.operator.color }]]) : undefined;
  return created.map((row) => toQueueItemDto(row, deviceNames, profiles));
}

/**
 * Where new entries can go ("Für"): the stations of the workspace in their order and its active bar devices by name.
 * Of a device only its id and name, nothing else (no user agent, expiry or stations).
 */
export async function listQueueTargets(workspace: Workspace): Promise<QueueTargetsDto> {
  const [stations, devices] = await Promise.all([
    prisma.barStation.findMany({
      where: { workspaceId: workspace.id },
      select: { id: true, name: true, color: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    prisma.workspaceDevice.findMany({
      where: { workspaceId: workspace.id, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
  ]);
  return { stations, devices };
}

export async function removeFromQueue(workspace: Workspace, input: QueueRemoveInput): Promise<QueueItemDto> {
  return runTx(async (tx) => {
    let itemId: string;
    if (input.queueItemId) {
      itemId = (await lockQueueItem(tx, workspace.id, input.queueItemId, input.cocktailId)).id;
    } else {
      // Legacy matches on the trimmed notes, mapping empty/'-' to null.
      const [oldest] = await tx.$queryRaw<ConsumedQueueRow[]>`
        SELECT id FROM "CocktailQueue"
        WHERE "workspaceId" = ${workspace.id} AND "cocktailId" = ${input.cocktailId} AND "notes" IS NOT DISTINCT FROM ${normalizeNotes(input.notes) ?? null}::text
        ORDER BY "createdAt" ASC, id ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (!oldest) throw new ApiError(404, 'NOT_FOUND', 'No cocktail in queue');
      itemId = oldest.id;
    }

    // The row is locked by this transaction, so the answer shows it exactly as it is deleted.
    const item = await tx.cocktailQueue.findFirstOrThrow({ where: { id: itemId }, include: queueItemInclude });
    const deviceNames = await loadDeviceNames(tx, workspace.id, queueDeviceIds([item]));
    const profiles = await loadProfileRefs(tx, workspace.id, queueProfileIds([item]));
    await tx.$executeRaw`DELETE FROM "CocktailQueue" WHERE id = ${itemId}`;
    await notifyWorkspaceEvent(tx, workspace.id, 'queue');
    return toQueueItemDto(item, deviceNames, profiles);
  });
}

export async function updateQueueItem(workspace: Workspace, actor: Actor, queueItemId: string, input: QueueUpdateInput): Promise<QueueItemDto> {
  return runTx(async (tx) => {
    const { count } = await tx.cocktailQueue.updateMany({
      where: { id: queueItemId, workspaceId: workspace.id },
      data: input.inProgress
        ? {
            inProgress: true,
            inProgressByUserId: actor.userId,
            inProgressByDeviceId: actor.deviceId,
            inProgressByProfileId: actor.profileId ?? null,
            inProgressAt: new Date(),
          }
        : { inProgress: false, inProgressByUserId: null, inProgressByDeviceId: null, inProgressByProfileId: null, inProgressAt: null },
    });
    if (count === 0) {
      throw new ApiError(404, 'NOT_FOUND', 'Queue item not found');
    }

    const updated = await tx.cocktailQueue.findFirst({ where: { id: queueItemId, workspaceId: workspace.id }, include: queueItemInclude });
    if (!updated) {
      throw new ApiError(404, 'NOT_FOUND', 'Queue item not found');
    }
    const deviceNames = await loadDeviceNames(tx, workspace.id, queueDeviceIds([updated]));
    const profiles = await loadProfileRefs(tx, workspace.id, queueProfileIds([updated]));
    await notifyWorkspaceEvent(tx, workspace.id, 'queue');
    return toQueueItemDto(updated, deviceNames, profiles);
  });
}
