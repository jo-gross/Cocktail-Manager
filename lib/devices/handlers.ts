/**
 * The hand-wired device routes (docs/DEVICES.md), outside the v1 document:
 * - `POST /api/device/pair`: public, same-origin only, limited by failed attempts per IP and the global failure budget; pairs
 *   the browser with a code and sets the `cm-device` cookie. Every failure answers the same.
 * - `GET /api/device`: the device of the browser for the bar view (device, bar basics, stations, plan), or `null`.
 * - `POST /api/device/unpair`: the device revokes itself and the cookie is cleared.
 *
 * None of them reads the personal session: the device cookie is the only credential here.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import HTTPMethod from 'http-method-enum';
import prisma from '../../prisma/prisma';
import { withHttpMethods } from '@middleware/api/handleMethods';
import { appendSetCookie, isSecureRequest } from '@lib/http/cookies';
import { isSameOriginRequest } from '@lib/http/sameOrigin';
import { getClientIp, TokenBucketRateLimiter } from '@lib/http/rateLimit';
import { sendFail, sendOk } from '@lib/http/responses';
import { ApiError } from '@lib/http/ApiError';
import { runTx } from '@lib/db/tx';
import { notifyDeviceEvent } from '@lib/events/notify';
import { devicePlanState } from '@lib/entitlements/guards';
import { DEVICE_WORKSPACE_SETTINGS, DevicePairSchema, type DeviceSessionDto } from '@lib/schemas/devices';
import { auditDeviceRevocation } from './audit';
import { clearDeviceCookie, hasDeviceCookie, serializeDeviceCookie } from './cookie';
import { authenticateDevice, devicePrincipal, type ActiveDevice } from './deviceAuth';
import { secondsUntil } from './lifetime';
import { pairWithCode, PAIRING_FAILURE_WINDOW_MS } from './pairing';

/**
 * Failed attempts per client IP (see `TRUST_PROXY`): 20, refilled over 10 minutes. Only failures count, so a venue can
 * pair any number of tablets from one network with a code for several devices; guessing across many IPs is bounded by
 * the global failure budget. Checked before an attempt and charged after a failure, like the guest menu PIN.
 */
export const PAIRING_FAILURES_PER_IP = 20;

function createPairingLimiter(): TokenBucketRateLimiter {
  return new TokenBucketRateLimiter({ capacity: PAIRING_FAILURES_PER_IP, refillPerSecond: PAIRING_FAILURES_PER_IP / (PAIRING_FAILURE_WINDOW_MS / 1000) });
}

let pairingLimiter = createPairingLimiter();

/** A fresh in-memory limiter (tests). */
export function resetPairingLimiter(): void {
  pairingLimiter = createPairingLimiter();
}

const FAILED_MESSAGE = 'The code is invalid or has expired';

function sendTooManyAttempts(res: NextApiResponse, retryAfterSeconds: number) {
  res.setHeader('Retry-After', String(Math.max(1, retryAfterSeconds)));
  return sendFail(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many pairing attempts, please try again later');
}

async function pair(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');

  const clientKey = `device-pair-failures:${getClientIp(req)}`;
  const allowance = pairingLimiter.peek(clientKey);
  if (!allowance.allowed) return sendTooManyAttempts(res, allowance.retryAfterSeconds);

  const parsed = DevicePairSchema.safeParse(req.body ?? {});
  // A malformed body is a failed attempt like a wrong code: the same answer, the same budget.
  const now = new Date();
  try {
    const result = await pairWithCode(req, parsed.success ? parsed.data.code : '', now);
    if (result.kind === 'budgetExhausted') return sendTooManyAttempts(res, 60);
    if (result.kind === 'failed') {
      pairingLimiter.take(clientKey);
      return sendFail(res, 400, 'PAIRING_FAILED', FAILED_MESSAGE);
    }
    appendSetCookie(res, serializeDeviceCookie(result.device.token, secondsUntil(result.device.expiresAt, now), isSecureRequest(req)));
    return sendOk(res, { workspaceId: result.device.workspaceId });
  } catch (error) {
    // Plan refusals (402) are the only answers that tell a valid code apart; the holder of a code may know that.
    if (error instanceof ApiError) return sendFail(res, error.status, error.code, error.message, error.issues);
    throw error;
  }
}

/** The configuration a paired browser runs with (see `DeviceSessionDto`). */
export async function loadDeviceSession(device: ActiveDevice): Promise<DeviceSessionDto> {
  const [settings, stations, plan] = await Promise.all([
    prisma.workspaceSetting.findMany({ where: { workspaceId: device.workspaceId, setting: { in: [...DEVICE_WORKSPACE_SETTINGS] } } }),
    prisma.barStation.findMany({
      where: { workspaceId: device.workspaceId },
      include: { _count: { select: { groups: true } } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    devicePlanState(device.workspaceId),
  ]);
  const principal = devicePrincipal(device);
  return {
    device: {
      id: device.id,
      name: device.name,
      access: principal.access,
      baseAccess: device.baseAccess,
      requireOperator: device.requireOperator,
      stationIds: principal.stationIds,
      groupMode: device.groupMode,
      allowShowAll: device.allowShowAll,
      queueFilter: device.queueFilter,
      language: device.language === 'de' || device.language === 'en' ? device.language : null,
      theme: device.theme === 'light' || device.theme === 'dark' || device.theme === 'auto' ? device.theme : null,
      keepAwake: device.keepAwake,
      expiresAt: device.expiresAt.toISOString(),
    },
    workspace: {
      id: device.workspace.id,
      name: device.workspace.name,
      setupCompletedAt: device.workspace.setupCompletedAt ? device.workspace.setupCompletedAt.toISOString() : null,
      settings: Object.fromEntries(settings.map((setting) => [setting.setting, setting.value])),
    },
    stations: stations.map((station) => ({
      id: station.id,
      name: station.name,
      color: station.color,
      sortOrder: station.sortOrder,
      groupCount: station._count.groups,
    })),
    plan,
  };
}

async function session(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const authenticated = await authenticateDevice(req);
  if (!authenticated) {
    // An unknown, revoked or expired device: the browser forgets it.
    if (hasDeviceCookie(req)) appendSetCookie(res, clearDeviceCookie(isSecureRequest(req)));
    return sendOk(res, null);
  }
  if (authenticated.renewedCookie) appendSetCookie(res, authenticated.renewedCookie);
  return sendOk(res, await loadDeviceSession(authenticated.device));
}

async function unpair(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');
  const authenticated = await authenticateDevice(req);
  appendSetCookie(res, clearDeviceCookie(isSecureRequest(req)));
  if (!authenticated) return sendOk(res, { unpaired: false });

  const { device } = authenticated;
  const unpaired = await runTx(async (tx) => {
    const now = new Date();
    const { count } = await tx.workspaceDevice.updateMany({ where: { id: device.id, revokedAt: null }, data: { revokedAt: now } });
    if (count === 0) return false;
    await auditDeviceRevocation(tx, device.workspaceId, { userId: null, deviceId: device.id }, device, 'unpaired', now);
    await notifyDeviceEvent(tx, device.workspaceId, device.id);
    return true;
  });
  return sendOk(res, { unpaired });
}

export const devicePairHandler = withHttpMethods({ [HTTPMethod.POST]: pair });
export const deviceSessionHandler = withHttpMethods({ [HTTPMethod.GET]: session });
export const deviceUnpairHandler = withHttpMethods({ [HTTPMethod.POST]: unpair });
