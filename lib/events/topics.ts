/**
 * Workspace event topics on the Postgres channel `cm_events` (pure, browser-safe).
 *
 * A notification only says *what* changed in *which* workspace; every app process loads the current state itself and
 * sends it to its open streams. Later stages add topics (device revocation, announcements, plan status) here.
 */
import { z } from 'zod';

export const EVENTS_CHANNEL = 'cm_events';

export const WORKSPACE_EVENT_TOPICS = ['queue'] as const;
export type WorkspaceEventTopic = (typeof WORKSPACE_EVENT_TOPICS)[number];

export const WorkspaceEventNotificationSchema = z.object({
  workspaceId: z.string().min(1),
  topic: z.enum(WORKSPACE_EVENT_TOPICS),
});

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
