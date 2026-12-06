/**
 * The hand-wired device routes (docs/DEVICES.md), outside the v1 document:
 * - `POST /api/device/pair`: public, same-origin only, limited by failed attempts per client and the global failure budget; pairs
 *   the browser with a code and sets the `cm-device` cookie. Every failure answers the same.
 * - `GET /api/device`: the device of the browser for the bar view (device, bar basics, stations, plan, operator), or `null`.
 * - `POST /api/device/unpair`: a MANAGER operator unpairs the device; the cookies are cleared.
 * The operator routes (`/api/device/profiles`, `/api/device/operator`) live in lib/devices/operatorHandlers.ts.
 *
 * None of them reads the personal session: the device cookie is the only credential here.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import HTTPMethod from 'http-method-enum';
import prisma from '../../prisma/prisma';
import { withHttpMethods } from '@middleware/api/handleMethods';
import { appendSetCookie, isSecureRequest } from '@lib/http/cookies';
import { isSameOriginRequest } from '@lib/http/sameOrigin';
import { clientNetworkKey, getClientIp, TokenBucketRateLimiter } from '@lib/http/rateLimit';
import { sendFail, sendOk } from '@lib/http/responses';
import { ApiError } from '@lib/http/ApiError';
import { runTx } from '@lib/db/tx';
import { notifyDeviceEvent } from '@lib/events/notify';
import { devicePlanState } from '@lib/entitlements/guards';
import { endDeviceOperatorSessions } from '@lib/profiles/lifecycle';
import { DEVICE_WORKSPACE_SETTINGS, DevicePairSchema, type DeviceOperatorDto, type DeviceSessionDto } from '@lib/schemas/devices';
import { auditDeviceRevocation } from './audit';
import { clearDeviceCookie, hasDeviceCookie, serializeDeviceCookie } from './cookie';
import { authenticateDevice, devicePrincipal, type ActiveDevice } from './deviceAuth';
import { loadDeviceProfiles } from './deviceProfiles';
import { secondsUntil } from './lifetime';
import { clearOperatorCookie, OPERATOR_ENDED_HEADER, readOperatorToken } from './operatorCookie';
import { activeOperatorLocksAt, authenticateOperator, clearsOperatorCookie, type ActiveOperator } from './operatorSession';
import { pairWithCode, PAIRING_FAILURE_WINDOW_MS } from './pairing';

/**
 * Failed attempts per client (its IP, see `TRUST_PROXY`; IPv6 addresses by their /64): 20, refilled over 10 minutes.
 * Only failures count, so a venue can pair any number of tablets from one network with a code for several devices;
 * guessing across many clients is bounded by the global failure budget. Every attempt takes an allowance before it
 * runs and gets it back unless it failed, and a client has at most one attempt in flight, so a burst of parallel
 * requests cannot pass the allowance.
 */
export const PAIRING_FAILURES_PER_IP = 20;

function createPairingLimiter(): TokenBucketRateLimiter {
  return new TokenBucketRateLimiter({ capacity: PAIRING_FAILURES_PER_IP, refillPerSecond: PAIRING_FAILURES_PER_IP / (PAIRING_FAILURE_WINDOW_MS / 1000) });
}

let pairingLimiter = createPairingLimiter();
/** Clients with an attempt running (per process, like the allowance). */
const pairingInFlight = new Set<string>();

/** A fresh in-memory limiter (tests). */
export function resetPairingLimiter(): void {
  pairingLimiter = createPairingLimiter();
  pairingInFlight.clear();
}

const FAILED_MESSAGE = 'The code is invalid or has expired';

function sendTooManyAttempts(res: NextApiResponse, retryAfterSeconds: number) {
  res.setHeader('Retry-After', String(Math.max(1, retryAfterSeconds)));
  return sendFail(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many pairing attempts, please try again later');
}

async function pair(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');

  const clientKey = `device-pair-failures:${clientNetworkKey(getClientIp(req))}`;
  // Checked and taken before any await, so parallel requests of one client see each other.
  if (pairingInFlight.has(clientKey)) return sendTooManyAttempts(res, 1);
  const allowance = pairingLimiter.take(clientKey);
  if (!allowance.allowed) return sendTooManyAttempts(res, allowance.retryAfterSeconds);
  pairingInFlight.add(clientKey);
  // Only a failed attempt keeps the allowance it took (an unexpected error as well).
  let refund = false;

  const parsed = DevicePairSchema.safeParse(req.body ?? {});
  // A malformed body is a failed attempt like a wrong code: the same answer, the same budget.
  const now = new Date();
  try {
    const result = await pairWithCode(req, parsed.success ? parsed.data.code : '', now);
    if (result.kind === 'failed') return sendFail(res, 400, 'PAIRING_FAILED', FAILED_MESSAGE);
    refund = true;
    if (result.kind === 'budgetExhausted') return sendTooManyAttempts(res, 60);
    appendSetCookie(res, serializeDeviceCookie(result.device.token, secondsUntil(result.device.expiresAt, now), isSecureRequest(req)));
    return sendOk(res, { workspaceId: result.device.workspaceId });
  } catch (error) {
    // Plan refusals (402) are the only answers that tell a valid code apart; the holder of a code may know that.
    if (error instanceof ApiError) {
      refund = true;
      return sendFail(res, error.status, error.code, error.message, error.issues);
    }
    throw error;
  } finally {
    pairingInFlight.delete(clientKey);
    if (refund) pairingLimiter.refund(clientKey);
  }
}

/** The operator as the device shows it: the profile's name and colour, its role and when it locks. */
export function operatorDto(active: ActiveOperator, now = new Date()): DeviceOperatorDto {
  const { operator } = active;
  return {
    profileId: operator.profileId,
    name: operator.name,
    color: operator.color,
    role: operator.role,
    attributed: operator.attributed,
    autoLockSeconds: active.autoLockSeconds,
    lockInSeconds: secondsUntil(activeOperatorLocksAt(active), now),
  };
}

/** The configuration a paired browser runs with (see `DeviceSessionDto`), with its operator. */
export async function loadDeviceSession(device: ActiveDevice, operator: ActiveOperator | null = null): Promise<DeviceSessionDto> {
  const principal = devicePrincipal(device, operator?.operator);
  const locked = principal.access === 'locked';
  const [settings, stations, { showPoweredBy, ...plan }, profiles] = await Promise.all([
    locked ? [] : prisma.workspaceSetting.findMany({ where: { workspaceId: device.workspaceId, setting: { in: [...DEVICE_WORKSPACE_SETTINGS] } } }),
    locked
      ? []
      : prisma.barStation.findMany({
          where: { workspaceId: device.workspaceId },
          include: { _count: { select: { groups: true } } },
          orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        }),
    devicePlanState(device.workspaceId),
    loadDeviceProfiles(device),
  ]);
  return {
    device: {
      id: device.id,
      name: device.name,
      access: principal.access,
      baseAccess: device.baseAccess,
      requireOperator: device.requireOperator,
      stationIds: locked ? [] : principal.stationIds,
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
      ...(device.workspace.image ? { image: device.workspace.image } : {}),
      setupCompletedAt: device.workspace.setupCompletedAt ? device.workspace.setupCompletedAt.toISOString() : null,
      publicSlug: device.workspace.publicSlug,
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
    ...(showPoweredBy ? { showPoweredBy: true } : {}),
    operator: operator ? operatorDto(operator) : null,
    profilesAvailable: profiles.length > 0,
  };
}

async function session(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const secure = isSecureRequest(req);
  const authenticated = await authenticateDevice(req);
  if (!authenticated) {
    // An unknown, revoked or expired device: the browser forgets it (and its operator).
    if (hasDeviceCookie(req)) appendSetCookie(res, clearDeviceCookie(secure));
    if (readOperatorToken(req)) appendSetCookie(res, clearOperatorCookie(secure));
    return sendOk(res, null);
  }
  if (authenticated.renewedCookie) appendSetCookie(res, authenticated.renewedCookie);
  const lookup = await authenticateOperator(req, authenticated.device);
  if (clearsOperatorCookie(lookup)) appendSetCookie(res, clearOperatorCookie(secure));
  if (lookup.kind === 'active') res.setHeader(OPERATOR_ENDED_HEADER, 'active');
  return sendOk(res, await loadDeviceSession(authenticated.device, lookup.kind === 'active' ? lookup.active : null));
}

async function unpair(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');
  const secure = isSecureRequest(req);
  const authenticated = await authenticateDevice(req);
  if (!authenticated) {
    appendSetCookie(res, clearDeviceCookie(secure));
    return sendOk(res, { unpaired: false });
  }

  // Only a MANAGER operator unpairs; anybody else at the bar could otherwise take the device out of service.
  const { device } = authenticated;
  const lookup = await authenticateOperator(req, device);
  if (clearsOperatorCookie(lookup)) appendSetCookie(res, clearOperatorCookie(secure));
  const operator = lookup.kind === 'active' ? lookup.active.operator : null;
  if (operator?.role !== 'MANAGER') {
    return sendFail(res, 403, 'OPERATOR_REQUIRED', 'Unpairing the device needs an operator with the role MANAGER, or a personal sign-in');
  }

  const unpaired = await runTx(async (tx) => {
    const now = new Date();
    const { count } = await tx.workspaceDevice.updateMany({
      where: { id: device.id, tokenHash: device.tokenHash, revokedAt: null, expiresAt: { gt: now } },
      data: { revokedAt: now },
    });
    if (count === 0) return false;
    await endDeviceOperatorSessions(tx, device.workspaceId, device.id, 'REVOKED', now);
    const actor = { userId: operator.linkedUserId, deviceId: device.id, profileId: operator.attributed ? operator.profileId : null };
    await auditDeviceRevocation(tx, device.workspaceId, actor, device, 'unpaired', now);
    await notifyDeviceEvent(tx, device.workspaceId, device.id);
    return true;
  });
  appendSetCookie(res, clearDeviceCookie(secure));
  appendSetCookie(res, clearOperatorCookie(secure));
  return sendOk(res, { unpaired });
}

export const devicePairHandler = withHttpMethods({ [HTTPMethod.POST]: pair });
export const deviceSessionHandler = withHttpMethods({ [HTTPMethod.GET]: session });
export const deviceUnpairHandler = withHttpMethods({ [HTTPMethod.POST]: unpair });
