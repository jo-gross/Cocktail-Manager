/**
 * Version-agnostic business logic for the queue (v1). Returns clean public DTOs
 * (lib/api/dto/queue.ts). Every path/body id is scoped to the caller's workspace.
 * Every write announces the change on `cm_events` in its transaction (live queue).
 */
import prisma from '../../../prisma/prisma';
import { ApiError } from '@lib/http/ApiError';
import { actorUserId } from '@lib/http/requestAuth';
import { assertIdsInWorkspace } from '@lib/api/scope';
import { queueItemInclude, toQueueItemDto } from '@lib/api/dto/queue';
import { runTx, type Db, type Tx } from '@lib/db/tx';
import { notifyWorkspaceEvent } from '@lib/events/notify';
import { computeQueueEtag } from '@lib/queue/etag';
import type { User, Workspace } from '@generated/prisma/client';
import type { QueueAddInput, QueueItemDto, QueueRemoveInput, QueueUpdateInput } from '@lib/schemas/queue';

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
  const etag = computeQueueEtag(
    rows.map((row) => ({ id: row.id, updatedAt: row.updatedAt, names: [row.cocktail.name, row.createdByUser?.name, row.inProgressByUser?.name] })),
  );
  return { items: rows.map(toQueueItemDto), etag };
}

export async function listQueue(workspace: Workspace): Promise<QueueItemDto[]> {
  return (await loadQueueSnapshot(workspace.id)).items;
}

export async function addToQueue(workspace: Workspace, user: User, input: QueueAddInput): Promise<QueueItemDto[]> {
  await assertIdsInWorkspace(prisma, workspace.id, { cocktail: [input.cocktailId] });

  const notes = normalizeNotes(input.notes) ?? null;
  // API keys act as their creator, so their items are attributed to that person; the master key stays null.
  const createdByUserId = actorUserId(user.id);
  const created = await runTx(async (tx) => {
    const rows = await tx.cocktailQueue.createManyAndReturn({
      data: Array.from({ length: input.amount ?? 1 }, () => ({ workspaceId: workspace.id, cocktailId: input.cocktailId, notes, createdByUserId })),
      include: queueItemInclude,
    });
    await notifyWorkspaceEvent(tx, workspace.id, 'queue');
    return rows;
  });
  return created.map(toQueueItemDto);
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
    await tx.$executeRaw`DELETE FROM "CocktailQueue" WHERE id = ${itemId}`;
    await notifyWorkspaceEvent(tx, workspace.id, 'queue');
    return toQueueItemDto(item);
  });
}

export async function updateQueueItem(workspace: Workspace, user: User, queueItemId: string, input: QueueUpdateInput): Promise<QueueItemDto> {
  return runTx(async (tx) => {
    const { count } = await tx.cocktailQueue.updateMany({
      where: { id: queueItemId, workspaceId: workspace.id },
      data: input.inProgress
        ? { inProgress: true, inProgressByUserId: actorUserId(user.id), inProgressAt: new Date() }
        : { inProgress: false, inProgressByUserId: null, inProgressAt: null },
    });
    if (count === 0) {
      throw new ApiError(404, 'NOT_FOUND', 'Queue item not found');
    }

    const updated = await tx.cocktailQueue.findFirst({ where: { id: queueItemId, workspaceId: workspace.id }, include: queueItemInclude });
    if (!updated) {
      throw new ApiError(404, 'NOT_FOUND', 'Queue item not found');
    }
    await notifyWorkspaceEvent(tx, workspace.id, 'queue');
    return toQueueItemDto(updated);
  });
}
