/**
 * The workspace event stream (`GET /api/v1/workspaces/{workspaceId}/events`, server only).
 *
 * The caller is authenticated before: a session member or a bar device. The stream sends the current state right
 * away, then one event per change, a heartbeat comment every 25 s and re-checks the principal every 60 s; a principal
 * that lost access gets `event: revoked` and the stream ends. Streams of a device also re-check at once when a
 * `device` notification names it: revoked or expired devices end immediately, changed devices get `event: device`
 * (`{ deviceId }`) and reload their configuration. An `operator` notification sends `event: operator` (`{ deviceId }`):
 * every tab of the device reloads its operator (the stream itself belongs to the device and stays open).
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import prisma from '../../prisma/prisma';
import { sendFail } from '@lib/http/responses';
import { formatSseComment, formatSseEvent, formatSseRetry } from '@lib/events/sse';
import { WorkspaceEventHub } from '@lib/events/hub';
import { loadQueueSnapshot } from '@lib/api/controllers/queue';
import { workspaceAccessError } from '@lib/entitlements/guards';

/** Who holds a stream and how to find out whether they still may. */
export interface StreamPrincipal {
  /** Counts toward the stream limit per workspace, e.g. `user:<id>`. */
  key: string;
  /** Streams of a bar device react to `device` notifications for it. */
  deviceId?: string;
  /** `null` while access remains, else the reason sent with `event: revoked`. */
  denial: () => Promise<string | null>;
}

/** A session user: allowed while they are a member of the workspace (any role). */
export function sessionStreamPrincipal(userId: string, workspaceId: string): StreamPrincipal {
  return {
    key: `user:${userId}`,
    denial: async () => ((await prisma.workspaceUser.count({ where: { workspaceId, userId } })) > 0 ? null : 'ACCESS_REVOKED'),
  };
}

/**
 * A bar device: allowed while it is neither revoked nor expired, still belongs to the workspace and its plan includes
 * devices in a usable status (with `ENTITLEMENTS_MODE=off` only the device row is read).
 */
export function deviceStreamPrincipal(req: NextApiRequest, deviceId: string, workspaceId: string): StreamPrincipal {
  return {
    key: `device:${deviceId}`,
    deviceId,
    denial: async () => {
      const device = await prisma.workspaceDevice.findUnique({ where: { id: deviceId }, select: { workspaceId: true, revokedAt: true, expiresAt: true } });
      if (!device || device.revokedAt || device.workspaceId !== workspaceId) return 'DEVICE_REVOKED';
      if (device.expiresAt.getTime() <= Date.now()) return 'DEVICE_EXPIRED';
      return (await workspaceAccessError(req, workspaceId, 'device'))?.code ?? null;
    },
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
  // Checks run one after another (timer and device notifications), so a stream is ended at most once.
  let checks: Promise<void> = Promise.resolve();
  let check: (deviceChanged: boolean) => void = () => undefined;

  const registration = hub.register({
    workspaceId,
    principalKey: principal.key,
    send: (chunk) => {
      if (!closed) res.write(chunk);
    },
    deviceId: principal.deviceId,
    onDeviceChanged: () => check(true),
    onOperatorChanged: () => {
      if (!closed && principal.deviceId) res.write(formatSseEvent('operator', { deviceId: principal.deviceId }));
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

    const runCheck = async (deviceChanged: boolean) => {
      if (closed) return;
      try {
        const reason = await principal.denial();
        if (closed) return;
        if (reason) {
          res.write(formatSseEvent('revoked', { reason }));
          close();
          res.end();
        } else if (deviceChanged && principal.deviceId) {
          res.write(formatSseEvent('device', { deviceId: principal.deviceId }));
        }
      } catch (error) {
        // A failed check keeps the stream; the next one decides.
        console.error('Event stream access check failed:', error);
      }
    };
    check = (deviceChanged) => {
      checks = checks.then(() => runCheck(deviceChanged));
    };

    let timerCheckRunning = false;
    const recheck = setInterval(() => {
      // A slow check is not stacked up by the timer; device notifications always queue one more.
      if (closed || timerCheckRunning) return;
      timerCheckRunning = true;
      check(false);
      void checks.finally(() => {
        timerCheckRunning = false;
      });
    }, hub.recheckMs);

    res.on('close', close);
    req.on?.('aborted', close);
  });
}
