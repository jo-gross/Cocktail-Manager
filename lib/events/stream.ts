/**
 * The workspace event stream (`GET /api/v1/workspaces/{workspaceId}/events`, server only).
 *
 * The caller is authenticated before: a session member or a bar device. The stream sends the current state right
 * away, then one event per change, a heartbeat comment every 25 s and re-checks the principal every 60 s (a person:
 * the session, the membership and the plan); a principal that lost access gets `event: revoked` and the stream ends.
 * Bar devices receive the state without user ids (lib/queue/deviceView.ts). Streams of a device also re-check at once
 * when a `device` notification names it: revoked or expired devices end immediately, changed devices get
 * `event: device` (`{ deviceId }`) and reload their configuration. An `operator` notification sends `event: operator` (`{ deviceId }`):
 * every tab of the device reloads its operator (the stream itself belongs to the device and stays open).
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import prisma from '../../prisma/prisma';
import { sendFail } from '@lib/http/responses';
import { formatSseComment, formatSseEvent, formatSseRetry } from '@lib/events/sse';
import { DEFAULT_MAX_STREAMS, DEFAULT_MAX_STREAMS_PER_PRINCIPAL_TOTAL, streamLimitFromEnv, WorkspaceEventHub } from '@lib/events/hub';
import { loadQueueSnapshot } from '@lib/api/controllers/queue';
import { queueSnapshotForDevice } from '@lib/queue/deviceView';
import { workspaceAccessError } from '@lib/entitlements/guards';
import { pruneOperatorSessionsPeriodically } from '@lib/devices/operatorRetention';
import { authenticateOperator } from '@lib/devices/operatorSession';
import { readDeviceToken } from '@lib/devices/cookie';
import { hashDeviceToken } from '@lib/devices/secrets';

/** Who holds a stream and how to find out whether they still may. */
export interface StreamPrincipal {
  /** Counts toward the stream limit per workspace, e.g. `user:<id>`. */
  key: string;
  /** Streams of a bar device react to `device` notifications for it. */
  deviceId?: string;
  /** `null` while access remains, else the reason sent with `event: revoked`. */
  denial: () => Promise<string | null>;
  /** PIN-only devices must still have an operator when a state update is sent. */
  needsOperatorCheck?: () => boolean;
}

/**
 * A session user: allowed while the Better Auth session the stream was opened with exists and has not expired (a
 * sign-out or "revoke sessions" deletes it), the user is a member of the workspace (any role) and its status lets
 * sessions read (`SUSPENDED` does not; `READ_ONLY` keeps reads, so the stream stays).
 */
export function sessionStreamPrincipal(req: NextApiRequest, userId: string, workspaceId: string, sessionId: string | null): StreamPrincipal {
  return {
    key: `user:${userId}`,
    denial: async () => {
      const session = sessionId ? await prisma.session.findUnique({ where: { id: sessionId }, select: { userId: true, expiresAt: true } }) : null;
      if (!session || session.userId !== userId) return 'SESSION_REVOKED';
      if (session.expiresAt.getTime() <= Date.now()) return 'SESSION_EXPIRED';
      if ((await prisma.workspaceUser.count({ where: { workspaceId, userId } })) === 0) return 'ACCESS_REVOKED';
      return (await workspaceAccessError(req, workspaceId, 'session'))?.code ?? null;
    },
  };
}

/**
 * A bar device: allowed while it is neither revoked nor expired, still belongs to the workspace and its plan includes
 * devices in a usable status (with `ENTITLEMENTS_MODE=off` only the device row is read).
 */
export function deviceStreamPrincipal(req: NextApiRequest, deviceId: string, workspaceId: string, requiresPin = false): StreamPrincipal {
  // The stream belongs to the browser that opened it: after "Neu koppeln" the device has a new token and this one ends.
  const token = readDeviceToken(req);
  const tokenHash = token ? hashDeviceToken(token) : null;
  return {
    key: `device:${deviceId}`,
    deviceId,
    needsOperatorCheck: () => requiresPin,
    denial: async () => {
      const device = await prisma.workspaceDevice.findUnique({
        where: { id: deviceId },
        select: { id: true, workspaceId: true, revokedAt: true, expiresAt: true, baseAccess: true, autoLockSeconds: true, maxRole: true, tokenHash: true },
      });
      if (!device || device.revokedAt || device.workspaceId !== workspaceId || device.tokenHash !== tokenHash) return 'DEVICE_REVOKED';
      if (device.expiresAt.getTime() <= Date.now()) return 'DEVICE_EXPIRED';
      requiresPin = device.baseAccess === 'LOCKED';
      if (requiresPin && (await authenticateOperator(req, device)).kind !== 'active') return 'OPERATOR_REQUIRED';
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

/** `Retry-After` of a refused stream (s); the client polls meanwhile and tries the stream again after about a minute. */
const REFUSED_RETRY_AFTER_SECONDS = 60;

const globalForEvents = globalThis as unknown as { workspaceEventHub?: WorkspaceEventHub };

/** The hub of this process (one `LISTEN` connection, shared by all streams; survives dev hot reloads). */
export function getWorkspaceEventHub(): WorkspaceEventHub {
  globalForEvents.workspaceEventHub ??= new WorkspaceEventHub({
    loaders: { queue: loadQueueSnapshot },
    deviceViews: { queue: queueSnapshotForDevice },
    maxStreamsPerPrincipalTotal: streamLimitFromEnv('EVENT_STREAMS_PER_PRINCIPAL', DEFAULT_MAX_STREAMS_PER_PRINCIPAL_TOTAL),
    maxStreams: streamLimitFromEnv('EVENT_STREAMS_MAX', DEFAULT_MAX_STREAMS),
  });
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
  let check: (deviceChanged: boolean, chunk?: string) => void = () => undefined;
  let pendingDeviceChecks = 0;

  const registration = hub.register({
    workspaceId,
    principalKey: principal.key,
    send: (chunk) => {
      if (closed) return;
      if (pendingDeviceChecks || principal.needsOperatorCheck?.()) check(false, chunk);
      else res.write(chunk);
    },
    deviceId: principal.deviceId,
    onDeviceChanged: () => {
      pendingDeviceChecks++;
      check(true);
    },
    onOperatorChanged: () => {
      if (closed || !principal.deviceId) return;
      const chunk = formatSseEvent('operator', { deviceId: principal.deviceId });
      if (principal.needsOperatorCheck?.()) check(false, chunk);
      else res.write(chunk);
    },
  });
  if (!registration.ok) {
    res.setHeader('Retry-After', String(REFUSED_RETRY_AFTER_SECONDS));
    if (registration.reason === 'STREAM_CAPACITY_REACHED') sendFail(res, 503, registration.reason, 'This server holds the most event streams it allows');
    else sendFail(res, 429, registration.reason, 'Too many open event streams');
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

    const runCheck = async (deviceChanged: boolean, chunk?: string) => {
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
        } else if (chunk) {
          res.write(chunk);
        }
      } catch (error) {
        // A failed check keeps the stream; the next one decides.
        console.error('Event stream access check failed:', error);
      }
    };
    check = (deviceChanged, chunk?) => {
      checks = checks.then(async () => {
        await runCheck(deviceChanged, chunk);
        if (deviceChanged) pendingDeviceChecks--;
      });
    };

    let timerCheckRunning = false;
    const recheck = setInterval(() => {
      // A slow check is not stacked up by the timer; device notifications always queue one more.
      if (closed || timerCheckRunning) return;
      timerCheckRunning = true;
      // Operator sessions nobody noticed ending are deleted even while nobody signs in (at most once a minute).
      void pruneOperatorSessionsPeriodically();
      check(false);
      void checks.finally(() => {
        timerCheckRunning = false;
      });
    }, hub.recheckMs);

    res.on('close', close);
    req.on?.('aborted', close);
  });
}
