/**
 * The hand-wired operator routes of a device (docs/DEVICES.md "Operators"), outside the v1 document, `no-store`. They
 * never read the personal session; writes are same-origin only.
 * - `GET /api/device/profiles`: the profiles of the picker (name, colour, lock state) and the device's PIN lock.
 * - `POST /api/device/operator` `{ profileId, pin }`: signs the profile in on this device and sets `cm-operator`.
 * - `DELETE /api/device/operator`: locks (signs the operator out).
 * - `POST /api/device/operator/activity`: the client reports interaction, which keeps the operator from locking.
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import HTTPMethod from 'http-method-enum';
import { withHttpMethods } from '@middleware/api/handleMethods';
import { appendSetCookie, isSecureRequest } from '@lib/http/cookies';
import { isSameOriginRequest } from '@lib/http/sameOrigin';
import { sendFail, sendOk } from '@lib/http/responses';
import { runTx } from '@lib/db/tx';
import { workspaceAccessError } from '@lib/entitlements/guards';
import { withStatusExemption } from '@lib/entitlements/statusGate';
import { isLockActive, lockSecondsLeft } from '@lib/profiles/lockout';
import { OPERATOR_MAX_SESSION_MS } from '@lib/profiles/config';
import { MANAGER_MIN_PIN_LENGTH } from '@lib/profiles/pin';
import { endOperatorSession } from '@lib/profiles/lifecycle';
import { OperatorSignInSchema, type DeviceProfilesDto } from '@lib/schemas/devices';
import { authenticateDevice, type AuthenticatedDevice } from './deviceAuth';
import { loadDeviceProfiles } from './deviceProfiles';
import { loadDeviceSession, operatorDto } from './handlers';
import { clearOperatorCookie, OPERATOR_COOKIE, OPERATOR_ENDED_HEADER, serializeOperatorCookie } from './operatorCookie';
import { pruneOperatorSessionsPeriodically } from './operatorRetention';
import { authenticateOperator, clearsOperatorCookie, recordOperatorActivity } from './operatorSession';
import { attemptPin } from './pinAttempt';

/** The device of the request, or an answer was sent (401; the renewed device cookie is passed on). */
async function requireDevice(req: NextApiRequest, res: NextApiResponse): Promise<AuthenticatedDevice | null> {
  const authenticated = await authenticateDevice(req);
  if (!authenticated) {
    sendFail(res, 401, 'UNAUTHENTICATED', 'not authenticated');
    return null;
  }
  if (authenticated.renewedCookie) appendSetCookie(res, authenticated.renewedCookie);
  return authenticated;
}

/** The plan gate of devices (feature `devices`, workspace status); answers and returns true when it refuses. */
async function refusedByPlan(req: NextApiRequest, res: NextApiResponse, workspaceId: string): Promise<boolean> {
  const error = await workspaceAccessError(req, workspaceId, 'device');
  if (!error) return false;
  sendFail(res, error.status, error.code, error.message, error.issues);
  return true;
}

function sendLocked(res: NextApiResponse, code: 'PROFILE_LOCKED' | 'DEVICE_PIN_LOCKED', lockedUntil: Date, now: Date) {
  const retryAfterSeconds = lockSecondsLeft(lockedUntil, now);
  res.setHeader('Retry-After', String(retryAfterSeconds));
  const message =
    code === 'PROFILE_LOCKED' ? 'The profile is locked after too many wrong PINs' : 'PIN entry on this device is locked after too many wrong PINs';
  return sendFail(res, 429, code, message, { retryAfterSeconds, hardLocked: false });
}

/** Locked until a manager unlocks it: no `Retry-After`, waiting does not help. */
function sendHardLocked(res: NextApiResponse) {
  return sendFail(res, 429, 'PROFILE_LOCKED', 'The profile is locked after too many wrong PINs until a manager unlocks it', {
    retryAfterSeconds: null,
    hardLocked: true,
  });
}

async function listProfiles(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  const authenticated = await requireDevice(req, res);
  if (!authenticated) return;
  const { device } = authenticated;
  if (await refusedByPlan(req, res, device.workspaceId)) return;
  const now = new Date();
  const profiles = await loadDeviceProfiles(device);
  const result: DeviceProfilesDto = {
    profiles: profiles.map((profile) => ({
      id: profile.id,
      name: profile.displayName,
      color: profile.color,
      lockedForSeconds: !profile.pinHardLockedAt && isLockActive(profile.lockedUntil, now) ? lockSecondsLeft(profile.lockedUntil, now) : null,
      hardLocked: profile.pinHardLockedAt !== null,
    })),
    deviceLockedForSeconds: isLockActive(device.pinLockedUntil, now) ? lockSecondsLeft(device.pinLockedUntil, now) : null,
  };
  return sendOk(res, result);
}

async function signIn(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');
  const authenticated = await requireDevice(req, res);
  if (!authenticated) return;
  const { device } = authenticated;
  if (await refusedByPlan(req, res, device.workspaceId)) return;
  const parsed = OperatorSignInSchema.safeParse(req.body ?? {});
  if (!parsed.success) return sendFail(res, 400, 'VALIDATION_ERROR', 'Invalid request body', parsed.error.issues);

  const now = new Date();
  const result = await attemptPin(device, parsed.data.profileId, parsed.data.pin, now, parsed.data.managerOnly);
  if (result.kind === 'deviceUnavailable') return sendFail(res, 401, 'UNAUTHENTICATED', 'not authenticated');
  if (result.kind === 'managerRequired') return sendFail(res, 403, 'OPERATOR_REQUIRED', 'A manager profile is required');
  if (result.kind === 'wrongPin') return sendFail(res, 400, 'PIN_INVALID', 'The PIN is wrong');
  if (result.kind === 'profileLocked') return sendLocked(res, 'PROFILE_LOCKED', result.lockedUntil, now);
  if (result.kind === 'profileHardLocked') return sendHardLocked(res);
  if (result.kind === 'deviceLocked') return sendLocked(res, 'DEVICE_PIN_LOCKED', result.lockedUntil, now);
  if (result.kind === 'pinUpdateRequired') {
    return sendFail(
      res,
      403,
      'PIN_UPDATE_REQUIRED',
      `This profile needs a new PIN of at least ${MANAGER_MIN_PIN_LENGTH} digits (set it under "Mein Bar-Profil")`,
      {
        minPinLength: MANAGER_MIN_PIN_LENGTH,
      },
    );
  }

  appendSetCookie(res, serializeOperatorCookie(result.token, OPERATOR_MAX_SESSION_MS / 1000, isSecureRequest(req)));
  await pruneOperatorSessionsPeriodically(now.getTime());
  const lookup = await authenticateOperator({ headers: { cookie: `${OPERATOR_COOKIE}=${result.token}` } }, device, now);
  if (lookup.kind === 'active') res.setHeader(OPERATOR_ENDED_HEADER, 'active');
  return sendOk(res, await loadDeviceSession(device, lookup.kind === 'active' ? lookup.active : null));
}

async function lock(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');
  appendSetCookie(res, clearOperatorCookie(isSecureRequest(req)));
  const authenticated = await authenticateDevice(req);
  if (!authenticated) return sendOk(res, null);
  if (authenticated.renewedCookie) appendSetCookie(res, authenticated.renewedCookie);
  const { device } = authenticated;
  // A session that is due anyway ends with its own reason (e.g. TIMEOUT) during the lookup.
  const lookup = await authenticateOperator(req, device);
  if (lookup.kind === 'active') {
    const { sessionId } = lookup.active.operator;
    await runTx((tx) => endOperatorSession(tx, device.workspaceId, sessionId, 'LOCK', new Date()));
  }
  return sendOk(res, await loadDeviceSession(device, null));
}

async function activity(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!isSameOriginRequest(req)) return sendFail(res, 403, 'FORBIDDEN', 'Cross-origin requests are not allowed');
  const authenticated = await requireDevice(req, res);
  if (!authenticated) return;
  const lookup = await authenticateOperator(req, authenticated.device);
  if (clearsOperatorCookie(lookup)) appendSetCookie(res, clearOperatorCookie(isSecureRequest(req)));
  if (lookup.kind !== 'active') return sendOk(res, { operator: null });
  await recordOperatorActivity(lookup.active);
  return sendOk(res, { operator: operatorDto(lookup.active) });
}

export const deviceProfilesHandler = withHttpMethods({ [HTTPMethod.GET]: listProfiles });
/** Signing in stays possible while the bar is read-only (reads of a MANAGER operator); locking always works. */
export const deviceOperatorHandler = withStatusExemption({ POST: ['READ_ONLY'] }, withHttpMethods({ [HTTPMethod.POST]: signIn, [HTTPMethod.DELETE]: lock }));
export const deviceOperatorActivityHandler = withHttpMethods({ [HTTPMethod.POST]: activity });
