/**
 * Workspace event topics on the Postgres channel `cm_events` (pure, browser-safe).
 *
 * A notification only says *what* changed in *which* workspace; every app process loads the current state itself and
 * sends it to its open streams. Later stages add topics (announcements, plan status) here.
 *
 * - `queue` (state topic): the queue of the workspace, sent to every stream on connect and after each change.
 * - `device`: a bar device was changed, revoked or paired; `deviceId: null` means every device of the workspace
 *   (revoke all, station changes). Only the streams of the named devices react: they re-check their access and either
 *   end with `event: revoked` or get `event: device` to reload their configuration.
 * - `operator`: the operator of a device signed in, locked, timed out or lost its profile (PIN reset, archived, member
 *   removed), or the profiles a device offers changed; `deviceId: null` means every device of the workspace. The
 *   streams of the named devices get `event: operator`, so every tab of the device reloads it at once.
 */
import { z } from 'zod';

export const EVENTS_CHANNEL = 'cm_events';

export const WORKSPACE_EVENT_TOPICS = ['queue', 'device', 'operator'] as const;
export type WorkspaceEventTopic = (typeof WORKSPACE_EVENT_TOPICS)[number];

/** Topics with a state that every stream receives on connect and after every change. */
export const STATE_TOPICS = ['queue'] as const satisfies readonly WorkspaceEventTopic[];
export type StateTopic = (typeof STATE_TOPICS)[number];

const WorkspaceIdField = z.string().min(1);

export const WorkspaceEventNotificationSchema = z.discriminatedUnion('topic', [
  z.object({ workspaceId: WorkspaceIdField, topic: z.literal('queue') }),
  z.object({ workspaceId: WorkspaceIdField, topic: z.literal('device'), deviceId: z.string().min(1).nullable() }),
  z.object({ workspaceId: WorkspaceIdField, topic: z.literal('operator'), deviceId: z.string().min(1).nullable() }),
]);

export type WorkspaceEventNotification = z.infer<typeof WorkspaceEventNotificationSchema>;

/** Parses a `cm_events` payload; unknown topics (newer app versions) and garbage yield null. */
export function parseWorkspaceEventNotification(payload: string | undefined): WorkspaceEventNotification | null {
  if (!payload) return null;
  try {
    const result = WorkspaceEventNotificationSchema.safeParse(JSON.parse(payload));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
