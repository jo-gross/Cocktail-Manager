/**
 * The workspace event stream (`GET /api/v1/workspaces/{workspaceId}/events`, server only).
 *
 * The caller is authenticated before (session member today; bar devices later bring their own principal). The stream
 * sends the current state right away, then one event per change, a heartbeat comment every 25 s and re-checks the
 * principal every 60 s; a principal that lost access gets `event: revoked` and the stream ends.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import prisma from '../../prisma/prisma';
import { sendFail } from '@lib/http/responses';
import { formatSseComment, formatSseEvent, formatSseRetry } from '@lib/events/sse';
import { WorkspaceEventHub } from '@lib/events/hub';
import { loadQueueSnapshot } from '@lib/api/controllers/queue';

/** Who holds a stream and how to find out whether they still may. */
export interface StreamPrincipal {
  /** Counts toward the stream limit per workspace, e.g. `user:<id>`. */
  key: string;
  stillAllowed: () => Promise<boolean>;
}

/** A session user: allowed while they are a member of the workspace (any role). */
export function sessionStreamPrincipal(userId: string, workspaceId: string): StreamPrincipal {
  return {
    key: `user:${userId}`,
    stillAllowed: async () => (await prisma.workspaceUser.count({ where: { workspaceId, userId } })) > 0,
  };
}

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  // `no-transform` also keeps Next's response compression from buffering the stream.
  'Cache-Control': 'no-cache, no-transform',
  // nginx buffers proxied responses unless told otherwise.
  'X-Accel-Buffering': 'no',
  Connection: 'keep-alive',
} as const;

/** Client reconnect delay after a dropped connection (ms). */
const RETRY_MS = 3_000;

const globalForEvents = globalThis as unknown as { workspaceEventHub?: WorkspaceEventHub };

/** The hub of this process (one `LISTEN` connection, shared by all streams; survives dev hot reloads). */
export function getWorkspaceEventHub(): WorkspaceEventHub {
  globalForEvents.workspaceEventHub ??= new WorkspaceEventHub({ loaders: { queue: loadQueueSnapshot } });
  return globalForEvents.workspaceEventHub;
}

/** Serves the stream until the client disconnects or loses access. Resolves when the stream is closed. */
export async function serveWorkspaceEventStream(
  req: NextApiRequest,
  res: NextApiResponse,
  workspaceId: string,
  principal: StreamPrincipal,
  hub: WorkspaceEventHub = getWorkspaceEventHub(),
): Promise<void> {
  let closed = false;
  const registration = hub.register({
    workspaceId,
    principalKey: principal.key,
    send: (chunk) => {
      if (!closed) res.write(chunk);
    },
  });
  if (!registration.ok) {
    sendFail(res, 429, registration.reason, 'Too many open event streams for this workspace');
    return;
  }

  res.writeHead(200, SSE_HEADERS);
  res.write(formatSseRetry(RETRY_MS));
  res.flushHeaders?.();

  await new Promise<void>((resolve) => {
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      clearInterval(recheck);
      registration.unregister();
      resolve();
    };

    const heartbeat = setInterval(() => {
      if (!closed) res.write(formatSseComment('heartbeat'));
    }, hub.heartbeatMs);

    let checking = false;
    const recheck = setInterval(async () => {
      if (closed || checking) return;
      checking = true;
      try {
        if (!(await principal.stillAllowed()) && !closed) {
          res.write(formatSseEvent('revoked', { reason: 'ACCESS_REVOKED' }));
          close();
          res.end();
        }
      } catch (error) {
        // A failed check keeps the stream; the next one decides.
        console.error('Event stream access check failed:', error);
      } finally {
        checking = false;
      }
    }, hub.recheckMs);

    res.on('close', close);
    req.on?.('aborted', close);
  });
}
