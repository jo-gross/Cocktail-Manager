/**
 * Announces a workspace change on `cm_events`. Call it inside the transaction that makes the change: Postgres delivers
 * the notification only on commit, so rolled-back changes announce nothing (identical notifications of one
 * transaction are delivered once).
 */
import type { Db } from '@lib/db/tx';
import { EVENTS_CHANNEL, type WorkspaceEventTopic } from '@lib/events/topics';

export async function notifyWorkspaceEvent(db: Db, workspaceId: string, topic: WorkspaceEventTopic): Promise<void> {
  await db.$executeRaw`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify({ workspaceId, topic })})`;
}
