/**
 * Announces a workspace change on `cm_events`. Call it inside the transaction that makes the change: Postgres delivers
 * the notification only on commit, so rolled-back changes announce nothing (identical notifications of one
 * transaction are delivered once).
 */
import type { Db } from '@lib/db/tx';
import { EVENTS_CHANNEL, type StateTopic, type WorkspaceEventNotification } from '@lib/events/topics';

async function notify(db: Db, notification: WorkspaceEventNotification): Promise<void> {
  await db.$executeRaw`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify(notification)})`;
}

export async function notifyWorkspaceEvent(db: Db, workspaceId: string, topic: StateTopic): Promise<void> {
  await notify(db, { workspaceId, topic });
}

/** A device was changed, revoked or paired; `null` = every device of the workspace. */
export async function notifyDeviceEvent(db: Db, workspaceId: string, deviceId: string | null): Promise<void> {
  await notify(db, { workspaceId, topic: 'device', deviceId });
}

/** The operator of a device changed (signed in, locked, ended) or its profiles did; `null` = every device of the workspace. */
export async function notifyOperatorEvent(db: Db, workspaceId: string, deviceId: string | null): Promise<void> {
  await notify(db, { workspaceId, topic: 'operator', deviceId });
}
