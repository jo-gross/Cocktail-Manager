/**
 * Pairing of bar devices (server only, docs/DEVICES.md).
 *
 * `pairWithCode` (behind `POST /api/device/pair`) runs as one transaction under a global advisory lock:
 * 1. the global failure budget: at most `PAIRING_FAILURE_BUDGET` failed attempts per instance within 10 minutes
 *    (rows in `DevicePairingFailure`; the lock makes count and insert atomic, so parallel guesses cannot overshoot);
 * 2. the code: normalised, looked up by its HMAC; unknown, malformed, expired, revoked and used-up codes are the same
 *    failure (one more row in the budget, the same answer);
 * 3. the device the browser held so far is revoked (one bar per device);
 * 4. on hosted instances the plan: feature `devices` and room in the `devices` limit (402, counted under the
 *    workspace lock of the guard); nothing is consumed then;
 * 5. the code is consumed atomically and the device created from its template, with an audit entry of the device.
 *
 * `pairBrowser` (behind `POST …/devices/pair-browser`, a manager's session) records a single-use code that is used
 * at once and creates the device the same way. It counts against no budget, so "Dieses Gerät einrichten" still works
 * while code pairing is refused.
 */
import type { NextApiRequest } from 'next';
import type { Prisma } from '@generated/prisma/client';
import { createLog } from '@lib/auditLog';
import { runTx, type Tx } from '@lib/db/tx';
import { ApiError } from '@lib/http/ApiError';
import type { Actor } from '@lib/http/requestAuth';
import { assertFeature, assertWithinLimit } from '@lib/entitlements/guards';
import { notifyDeviceEvent } from '@lib/events/notify';
import { endDeviceOperatorSessions } from '@lib/profiles/lifecycle';
import { DeviceTemplateSchema, SINGLE_USE_CODE_MINUTES, type DeviceTemplate } from '@lib/schemas/devices';
import { auditDeviceRevocation, deviceAuditSnapshot, DEVICE_ENTITY } from './audit';
import { readDeviceToken } from './cookie';
import { truncateUserAgent } from './deviceAuth';
import { slidingDeviceExpiry } from './lifetime';
import { normalizePairingCode } from './pairingCode';
import { hashDeviceToken, hashPairingCode, isDeviceTokenShape, newDeviceToken, newPairingCode } from './secrets';

export const PAIRING_FAILURE_WINDOW_MS = 10 * 60 * 1000;
/**
 * Failed attempts per instance within `PAIRING_FAILURE_WINDOW_MS`. Codes have 40 bits: even with 50 codes open all the
 * time and attacks held at this cap for a year, the chance to hit one is about 0.2 % (docs/DEVICES.md).
 */
export const PAIRING_FAILURE_BUDGET = 1000;
const PAIRING_LOCK = 'device-pairing';
/** Waiting longer for the pairing lock (many parallel attempts) answers "try again later". */
const PAIRING_LOCK_TIMEOUT = '2s';

export interface PairedDevice {
  workspaceId: string;
  deviceId: string;
  /** The new device token for the `cm-device` cookie (never stored). */
  token: string;
  expiresAt: Date;
}

export type PairWithCodeResult = { kind: 'paired'; device: PairedDevice } | { kind: 'failed' } | { kind: 'budgetExhausted' };

/** Station ids of the template that still exist in the workspace, in template order, with their names. */
async function existingStations(tx: Tx, workspaceId: string, stationIds: readonly string[]): Promise<Array<{ id: string; name: string }>> {
  if (stationIds.length === 0) return [];
  const rows = await tx.barStation.findMany({ where: { workspaceId, id: { in: [...stationIds] } }, select: { id: true, name: true } });
  return stationIds.flatMap((id) => rows.filter((row) => row.id === id));
}

/** Revokes the device the request's cookie belongs to (a browser holds one device), with audit and notification. */
async function revokePreviousDevice(tx: Tx, req: NextApiRequest, now: Date): Promise<void> {
  const token = readDeviceToken(req);
  if (!token || !isDeviceTokenShape(token)) return;
  const previous = await tx.workspaceDevice.findUnique({
    where: { tokenHash: hashDeviceToken(token) },
    select: { id: true, name: true, workspaceId: true, revokedAt: true },
  });
  if (!previous || previous.revokedAt) return;
  await tx.workspaceDevice.update({ where: { id: previous.id }, data: { revokedAt: now } });
  await endDeviceOperatorSessions(tx, previous.workspaceId, previous.id, 'REVOKED', now);
  await auditDeviceRevocation(tx, previous.workspaceId, { userId: null, deviceId: previous.id }, previous, 'paired again', now);
  await notifyDeviceEvent(tx, previous.workspaceId, previous.id);
}

interface CreateDeviceOptions {
  workspaceId: string;
  template: DeviceTemplate;
  name: string;
  pairedByUserId: string | null;
  pairingCodeId: string;
  /** Author of the audit entry: the new device itself (code) or the manager (this browser). */
  actor: (deviceId: string) => Actor;
  userAgent: string | null;
  now: Date;
}

async function createDevice(tx: Tx, options: CreateDeviceOptions): Promise<PairedDevice> {
  const { workspaceId, template, now } = options;
  const stations = await existingStations(tx, workspaceId, template.stationIds);
  const token = newDeviceToken();
  const expiresAt = slidingDeviceExpiry(now, now);
  const device = await tx.workspaceDevice.create({
    data: {
      workspaceId,
      name: options.name,
      tokenHash: hashDeviceToken(token),
      baseAccess: template.baseAccess,
      requireOperator: template.requireOperator,
      maxRole: template.maxRole,
      groupMode: template.groupMode,
      allowShowAll: template.allowShowAll,
      queueFilter: template.queueFilter,
      autoLockSeconds: template.autoLockSeconds,
      language: template.language,
      theme: template.theme,
      keepAwake: template.keepAwake,
      pairedAt: now,
      pairedByUserId: options.pairedByUserId,
      expiresAt,
      lastSeenAt: now,
      userAgent: options.userAgent,
      stations: { create: stations.map((station, sortOrder) => ({ stationId: station.id, sortOrder })) },
    },
    select: { id: true },
  });
  const snapshot = deviceAuditSnapshot(
    { ...template, name: options.name, stations: stations.map((station) => station.name) },
    { pairingCodeId: options.pairingCodeId, pairedByUserId: options.pairedByUserId },
  );
  await createLog(tx, workspaceId, options.actor(device.id), DEVICE_ENTITY, device.id, 'CREATE', null, snapshot);
  await notifyDeviceEvent(tx, workspaceId, device.id);
  return { workspaceId, deviceId: device.id, token, expiresAt };
}

/** Plan checks of a new device (hosted instances only; no queries with `ENTITLEMENTS_MODE=off`). */
async function assertDeviceAllowed(tx: Tx, workspaceId: string): Promise<void> {
  await assertFeature(workspaceId, 'devices', tx);
  await assertWithinLimit(tx, workspaceId, 'devices');
}

async function recordFailure(tx: Tx, now: Date): Promise<void> {
  await tx.devicePairingFailure.deleteMany({ where: { createdAt: { lte: new Date(now.getTime() - PAIRING_FAILURE_WINDOW_MS) } } });
  await tx.devicePairingFailure.create({ data: { createdAt: now } });
}

function isLockTimeout(error: unknown): boolean {
  const text = error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta ?? '')}` : '';
  return /55P03|lock timeout|canceling statement due to lock timeout/i.test(text);
}

/**
 * Pairs the calling browser with a pairing code. Plan refusals throw `ApiError` (402); everything else answers
 * uniformly (`failed`), or `budgetExhausted` when the instance saw too many failures (also while the pairing lock is
 * congested).
 */
export async function pairWithCode(req: NextApiRequest, rawCode: string, now = new Date()): Promise<PairWithCodeResult> {
  try {
    return await runTx(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${PAIRING_LOCK_TIMEOUT}'`);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${PAIRING_LOCK}))`;

        const failures = await tx.devicePairingFailure.count({ where: { createdAt: { gt: new Date(now.getTime() - PAIRING_FAILURE_WINDOW_MS) } } });
        if (failures >= PAIRING_FAILURE_BUDGET) return { kind: 'budgetExhausted' } as const;

        const code = normalizePairingCode(rawCode);
        const record = code ? await tx.devicePairingCode.findUnique({ where: { codeHash: hashPairingCode(code) } }) : null;
        const template = record ? DeviceTemplateSchema.safeParse(record.template) : null;
        if (!record || !template?.success || record.revokedAt || record.expiresAt.getTime() <= now.getTime() || record.uses >= record.maxUses) {
          await recordFailure(tx, now);
          return { kind: 'failed' } as const;
        }

        await revokePreviousDevice(tx, req, now);
        await assertDeviceAllowed(tx, record.workspaceId);

        const { count } = await tx.devicePairingCode.updateMany({
          where: { id: record.id, revokedAt: null, expiresAt: { gt: now }, uses: { lt: record.maxUses } },
          data: { uses: { increment: 1 } },
        });
        if (count === 0) throw new ApiError(400, 'PAIRING_FAILED', 'The code is invalid or has expired');

        const uses = record.uses + 1;
        const device = await createDevice(tx, {
          workspaceId: record.workspaceId,
          template: template.data,
          name: record.maxUses > 1 ? `${template.data.name} ${uses}` : template.data.name,
          pairedByUserId: record.createdById,
          pairingCodeId: record.id,
          actor: (deviceId) => ({ userId: null, deviceId }),
          userAgent: truncateUserAgent(req.headers['user-agent']),
          now,
        });
        return { kind: 'paired', device } as const;
      },
      { timeout: 10_000 },
    );
  } catch (error) {
    if (isLockTimeout(error)) return { kind: 'budgetExhausted' };
    throw error;
  }
}

export interface NewPairingCode {
  id: string;
  /** Normalised code (8 characters), shown once. */
  code: string;
}

/** A fresh code whose HMAC is not taken (40 bits: a collision is practically impossible, but never fatal). */
export async function uniquePairingCode(tx: Tx): Promise<{ code: string; codeHash: string }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newPairingCode();
    const codeHash = hashPairingCode(code);
    if (!(await tx.devicePairingCode.findUnique({ where: { codeHash }, select: { id: true } }))) return { code, codeHash };
  }
  throw new Error('Could not generate a unique pairing code');
}

/**
 * Pairs the calling browser for a manager's session: a single-use code (used at once) for the audit trail, then the
 * device. Plan refusals throw `ApiError` (402).
 */
export async function pairBrowser(req: NextApiRequest, workspaceId: string, userId: string, template: DeviceTemplate, now = new Date()): Promise<PairedDevice> {
  return runTx(async (tx) => {
    await revokePreviousDevice(tx, req, now);
    await assertDeviceAllowed(tx, workspaceId);
    const { codeHash } = await uniquePairingCode(tx);
    const code = await tx.devicePairingCode.create({
      data: {
        workspaceId,
        codeHash,
        template: template as unknown as Prisma.InputJsonValue,
        maxUses: 1,
        uses: 1,
        expiresAt: new Date(now.getTime() + SINGLE_USE_CODE_MINUTES * 60 * 1000),
        createdById: userId,
        createdAt: now,
      },
      select: { id: true },
    });
    return createDevice(tx, {
      workspaceId,
      template,
      name: template.name,
      pairedByUserId: userId,
      pairingCodeId: code.id,
      actor: () => ({ userId, deviceId: null }),
      userAgent: truncateUserAgent(req.headers['user-agent']),
      now,
    });
  });
}
