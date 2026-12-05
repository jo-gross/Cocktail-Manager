/**
 * Version-agnostic business logic for the management of bar devices (v1, docs/DEVICES.md). Every lookup and write is
 * scoped by `workspaceId`; station ids of bodies are proven to belong to the workspace. Every change writes an audit
 * entry and notifies the `device` topic in its transaction, so open streams of the device react at once (revoked:
 * `event: revoked` and closed; changed: `event: device`).
 */
import type { IncomingMessage } from 'http';
import QRCode from 'qrcode';
import prisma from '../../../prisma/prisma';
import type { Prisma, User, Workspace } from '@generated/prisma/client';
import { createLog } from '@lib/auditLog';
import { assertIdsInWorkspace } from '@lib/api/scope';
import { lockWorkspaceScope, runTx, type Db } from '@lib/db/tx';
import { ApiError } from '@lib/http/ApiError';
import { actorUserId } from '@lib/http/requestAuth';
import { assertFeature, assertWithinLimit } from '@lib/entitlements/guards';
import { notifyDeviceEvent, notifyOperatorEvent } from '@lib/events/notify';
import { effectiveDeviceTier } from '@lib/devices/access';
import { auditDeviceRevocation, deviceAuditSnapshot, DEVICE_ENTITY, PAIRING_CODE_ENTITY } from '@lib/devices/audit';
import { isDeviceActive } from '@lib/devices/deviceAuth';
import { formatPairingCode, pairingPath } from '@lib/devices/pairingCode';
import { uniquePairingCode } from '@lib/devices/pairing';
import { getPublicOrigin } from '@lib/guest-menu/server';
import { endDeviceOperatorSessions } from '@lib/profiles/lifecycle';
import { devicePinScope, isLockActive } from '@lib/profiles/lockout';
import {
  DeviceTemplateSchema,
  MAX_OPEN_PAIRING_CODES,
  SINGLE_USE_CODE_MINUTES,
  resolveDeviceTemplate,
  type DeviceDto,
  type DeviceStatus,
  type DeviceTemplate,
  type DeviceUpdateInput,
  type PairingCodeCreateInput,
  type PairingCodeCreated,
  type PairingCodeDto,
  type RevokeResult,
} from '@lib/schemas/devices';

const PAIRING_CODES_LOCK = 'device-pairing-codes';

export const deviceInclude = {
  stations: { select: { stationId: true, station: { select: { name: true } } }, orderBy: [{ sortOrder: 'asc' }, { stationId: 'asc' }] },
  pairedByUser: { select: { id: true, name: true } },
} satisfies Prisma.WorkspaceDeviceInclude;

type DeviceRow = Prisma.WorkspaceDeviceGetPayload<{ include: typeof deviceInclude }>;

const iso = (date: Date | null) => (date ? date.toISOString() : null);

export function deviceStatus(device: { revokedAt: Date | null; expiresAt: Date }, now = new Date()): DeviceStatus {
  if (device.revokedAt) return 'revoked';
  return isDeviceActive(device, now) ? 'active' : 'expired';
}

export function toDeviceDto(device: DeviceRow, now = new Date()): DeviceDto {
  return {
    id: device.id,
    name: device.name,
    status: deviceStatus(device, now),
    access: effectiveDeviceTier(device),
    stationIds: device.stations.map((entry) => entry.stationId),
    baseAccess: device.baseAccess,
    requireOperator: device.requireOperator,
    // Never anything above MANAGER on a device (the schema refuses ADMIN and OWNER).
    maxRole: device.maxRole === 'USER' ? 'USER' : 'MANAGER',
    groupMode: device.groupMode,
    allowShowAll: device.allowShowAll,
    queueFilter: device.queueFilter,
    autoLockSeconds: device.autoLockSeconds,
    language: device.language === 'de' || device.language === 'en' ? device.language : null,
    theme: device.theme === 'light' || device.theme === 'dark' || device.theme === 'auto' ? device.theme : null,
    keepAwake: device.keepAwake,
    pairedAt: device.pairedAt.toISOString(),
    pairedBy: device.pairedByUser ? { id: device.pairedByUser.id, name: device.pairedByUser.name } : null,
    lastSeenAt: iso(device.lastSeenAt),
    expiresAt: device.expiresAt.toISOString(),
    revokedAt: iso(device.revokedAt),
    userAgent: device.userAgent,
    pinLockedUntil: isLockActive(device.pinLockedUntil, now) ? device.pinLockedUntil.toISOString() : null,
  };
}

function deviceSnapshot(device: DeviceRow): Record<string, unknown> {
  const dto = toDeviceDto(device);
  return deviceAuditSnapshot({ ...dto, stations: device.stations.map((entry) => entry.station.name) });
}

async function findDevice(db: Db, workspaceId: string, deviceId: string): Promise<DeviceRow | null> {
  return db.workspaceDevice.findFirst({ where: { id: deviceId, workspaceId }, include: deviceInclude });
}

export async function listDevices(workspace: Workspace, query: { status: 'active' | 'all' }): Promise<DeviceDto[]> {
  const now = new Date();
  const rows = await prisma.workspaceDevice.findMany({
    where: { workspaceId: workspace.id, ...(query.status === 'active' ? { revokedAt: null, expiresAt: { gt: now } } : {}) },
    include: deviceInclude,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const devices = rows.map((row) => toDeviceDto(row, now));
  const rank = { active: 0, expired: 1, revoked: 2 } as const;
  return devices.sort((a, b) => rank[a.status] - rank[b.status]);
}

export async function updateDevice(workspace: Workspace, user: User, deviceId: string, input: DeviceUpdateInput): Promise<DeviceDto> {
  const updated = await runTx(async (tx) => {
    const before = await findDevice(tx, workspace.id, deviceId);
    if (!before) throw new ApiError(404, 'NOT_FOUND', 'Device not found');
    if (before.revokedAt) throw new ApiError(409, 'DEVICE_REVOKED', 'The device is revoked');
    if (input.stationIds) await assertIdsInWorkspace(tx, workspace.id, { station: input.stationIds });

    const { stationIds, ...fields } = input;
    await tx.workspaceDevice.update({ where: { id: deviceId, workspaceId: workspace.id }, data: fields });
    if (stationIds) {
      await tx.workspaceDeviceStation.deleteMany({ where: { deviceId } });
      await tx.workspaceDeviceStation.createMany({ data: stationIds.map((stationId, sortOrder) => ({ deviceId, stationId, sortOrder })) });
    }

    const after = (await findDevice(tx, workspace.id, deviceId))!;
    await createLog(tx, workspace.id, user.id, DEVICE_ENTITY, deviceId, 'UPDATE', deviceSnapshot(before), deviceSnapshot(after));
    await notifyDeviceEvent(tx, workspace.id, deviceId);
    return after;
  });
  return toDeviceDto(updated);
}

/**
 * "PIN-Sperre aufheben": lifts the PIN lock of a device and resets its count of wrong PINs (docs/DEVICES.md "PIN"). It
 * runs under the device's PIN lock scope, so no attempt in flight counts against the reset. A reset is audited; a
 * lifted lock also tells the device, whose profile picker offers PIN entry again at once.
 */
export async function unlockDevicePin(workspace: Workspace, user: User, deviceId: string): Promise<DeviceDto> {
  const updated = await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, devicePinScope(deviceId));
    const device = await findDevice(tx, workspace.id, deviceId);
    if (!device) throw new ApiError(404, 'NOT_FOUND', 'Device not found');
    if (device.revokedAt) throw new ApiError(409, 'DEVICE_REVOKED', 'The device is revoked');
    const now = new Date();
    const locked = isLockActive(device.pinLockedUntil, now);
    if (!locked && device.failedPinAttempts === 0) return device;

    await tx.workspaceDevice.update({
      where: { id: deviceId, workspaceId: workspace.id },
      data: { failedPinAttempts: 0, pinFailureWindowStartAt: null, pinLockedUntil: null },
    });
    await createLog(
      tx,
      workspace.id,
      { userId: actorUserId(user.id), deviceId: null },
      DEVICE_ENTITY,
      deviceId,
      'UPDATE',
      { name: device.name, pinLockedUntil: locked ? device.pinLockedUntil!.toISOString() : null, failedPinAttempts: device.failedPinAttempts },
      { name: device.name, pinLockedUntil: null, failedPinAttempts: 0, reason: 'pin unlocked' },
    );
    if (locked) await notifyOperatorEvent(tx, workspace.id, deviceId);
    return (await findDevice(tx, workspace.id, deviceId))!;
  });
  return toDeviceDto(updated);
}

/** Revokes one device at once; `count` 0 when it was revoked already. */
export async function revokeDevice(workspace: Workspace, user: User, deviceId: string): Promise<RevokeResult> {
  return runTx(async (tx) => {
    const device = await tx.workspaceDevice.findFirst({
      where: { id: deviceId, workspaceId: workspace.id },
      select: { id: true, name: true, revokedAt: true },
    });
    if (!device) throw new ApiError(404, 'NOT_FOUND', 'Device not found');
    const now = new Date();
    const { count } = await tx.workspaceDevice.updateMany({ where: { id: deviceId, workspaceId: workspace.id, revokedAt: null }, data: { revokedAt: now } });
    if (count === 0) return { count: 0 };
    await endDeviceOperatorSessions(tx, workspace.id, deviceId, 'REVOKED', now);
    await auditDeviceRevocation(tx, workspace.id, { userId: actorUserId(user.id), deviceId: null }, device, 'revoked', now);
    await notifyDeviceEvent(tx, workspace.id, deviceId);
    return { count };
  });
}

/** "Alle Geräte abmelden": revokes every device of the workspace that is not revoked yet. */
export async function revokeAllDevices(workspace: Workspace, user: User): Promise<RevokeResult> {
  return runTx(async (tx) => {
    const devices = await tx.workspaceDevice.findMany({ where: { workspaceId: workspace.id, revokedAt: null }, select: { id: true, name: true } });
    if (devices.length === 0) return { count: 0 };
    const now = new Date();
    const { count } = await tx.workspaceDevice.updateMany({
      where: { workspaceId: workspace.id, id: { in: devices.map((device) => device.id) }, revokedAt: null },
      data: { revokedAt: now },
    });
    for (const device of devices) {
      await endDeviceOperatorSessions(tx, workspace.id, device.id, 'REVOKED', now);
      await auditDeviceRevocation(tx, workspace.id, { userId: actorUserId(user.id), deviceId: null }, device, 'revoked all', now);
    }
    await notifyDeviceEvent(tx, workspace.id, null);
    return { count };
  });
}

// ---------------------------------------------------------------------------
// Pairing codes
// ---------------------------------------------------------------------------

const pairingCodeInclude = { createdBy: { select: { id: true, name: true } } } satisfies Prisma.DevicePairingCodeInclude;
type PairingCodeRow = Prisma.DevicePairingCodeGetPayload<{ include: typeof pairingCodeInclude }>;

function openCodeWhere(workspaceId: string, now: Date) {
  return { workspaceId, revokedAt: null, expiresAt: { gt: now }, maxUses: 1, uses: 0 } satisfies Prisma.DevicePairingCodeWhereInput;
}

function toPairingCodeDto(row: PairingCodeRow, template: DeviceTemplate): PairingCodeDto {
  return {
    id: row.id,
    template,
    maxUses: row.maxUses,
    uses: row.uses,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy ? { id: row.createdBy.id, name: row.createdBy.name } : null,
    deviceId: row.deviceId,
  };
}

async function openCodes(db: Db, workspaceId: string, now: Date): Promise<Array<{ row: PairingCodeRow; template: DeviceTemplate }>> {
  const rows = await db.devicePairingCode.findMany({
    where: openCodeWhere(workspaceId, now),
    include: pairingCodeInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return rows.flatMap((row) => {
    const template = DeviceTemplateSchema.safeParse(row.template);
    return template.success ? [{ row, template: template.data }] : [];
  });
}

export async function listPairingCodes(workspace: Workspace): Promise<PairingCodeDto[]> {
  return (await openCodes(prisma, workspace.id, new Date())).map(({ row, template }) => toPairingCodeDto(row, template));
}

/** Absolute pairing URL: the origin the manager's browser uses (it sent `Origin`), else the public URL of the app. */
function pairingUrl(req: IncomingMessage, code: string): string {
  const origin = req.headers.origin;
  const base = typeof origin === 'string' && /^https?:\/\/[^/\s]+$/i.test(origin) ? origin : getPublicOrigin(req);
  return `${base}${pairingPath(code)}`;
}

export async function createPairingCode(req: IncomingMessage, workspace: Workspace, user: User, input: PairingCodeCreateInput): Promise<PairingCodeCreated> {
  const template = resolveDeviceTemplate(input.device);
  const minutes = input.validMinutes ?? SINGLE_USE_CODE_MINUTES;

  const created = await runTx(async (tx) => {
    // Plan guards first (they lock per key), then the workspace's own lock.
    await assertFeature(workspace.id, 'devices', tx);
    await assertWithinLimit(tx, workspace.id, 'devices');
    await lockWorkspaceScope(tx, workspace.id, PAIRING_CODES_LOCK);
    await assertIdsInWorkspace(tx, workspace.id, { station: template.stationIds });

    const now = new Date();
    if ((await openCodes(tx, workspace.id, now)).length >= MAX_OPEN_PAIRING_CODES) {
      throw new ApiError(409, 'PAIRING_CODE_LIMIT_REACHED', `A workspace can have at most ${MAX_OPEN_PAIRING_CODES} open pairing codes`);
    }
    const { code, codeHash } = await uniquePairingCode(tx);
    const row = await tx.devicePairingCode.create({
      data: {
        workspaceId: workspace.id,
        codeHash,
        template: template as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(now.getTime() + minutes * 60 * 1000),
        // The master key has no user row.
        createdById: actorUserId(user.id),
        createdAt: now,
      },
      include: pairingCodeInclude,
    });
    await createLog(tx, workspace.id, user.id, PAIRING_CODE_ENTITY, row.id, 'CREATE', null, {
      name: template.name,
      maxUses: row.maxUses,
      expiresAt: row.expiresAt.toISOString(),
      baseAccess: template.baseAccess,
    });
    return { row, code };
  });

  const url = pairingUrl(req, created.code);
  const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return { code: formatPairingCode(created.code), url, qrSvg, pairingCode: toPairingCodeDto(created.row, template) };
}

/**
 * "Neu koppeln": a single-use code that moves `deviceId` to a new browser (lib/devices/pairing.ts). Older open codes of
 * the device are revoked, so only the newest one works.
 */
export async function createRepairCode(req: IncomingMessage, workspace: Workspace, user: User, deviceId: string): Promise<PairingCodeCreated> {
  const created = await runTx(async (tx) => {
    await assertFeature(workspace.id, 'devices', tx);
    await lockWorkspaceScope(tx, workspace.id, PAIRING_CODES_LOCK);
    const device = await findDevice(tx, workspace.id, deviceId);
    if (!device) throw new ApiError(404, 'NOT_FOUND', 'Device not found');
    if (device.revokedAt) throw new ApiError(409, 'DEVICE_REVOKED', 'The device is revoked');

    const now = new Date();
    const replaced = await tx.devicePairingCode.updateMany({
      where: { ...openCodeWhere(workspace.id, now), deviceId },
      data: { revokedAt: now },
    });
    if ((await openCodes(tx, workspace.id, now)).length >= MAX_OPEN_PAIRING_CODES) {
      throw new ApiError(409, 'PAIRING_CODE_LIMIT_REACHED', `A workspace can have at most ${MAX_OPEN_PAIRING_CODES} open pairing codes`);
    }
    const dto = toDeviceDto(device, now);
    // The template is what the list of open codes shows; pairing keeps the device's own configuration.
    const template = DeviceTemplateSchema.parse({ ...dto, name: device.name });
    const { code, codeHash } = await uniquePairingCode(tx);
    const row = await tx.devicePairingCode.create({
      data: {
        workspaceId: workspace.id,
        codeHash,
        template: template as unknown as Prisma.InputJsonValue,
        maxUses: 1,
        expiresAt: new Date(now.getTime() + SINGLE_USE_CODE_MINUTES * 60 * 1000),
        createdById: actorUserId(user.id),
        createdAt: now,
        deviceId,
      },
      include: pairingCodeInclude,
    });
    await createLog(tx, workspace.id, user.id, PAIRING_CODE_ENTITY, row.id, 'CREATE', null, {
      name: template.name,
      deviceId,
      maxUses: 1,
      expiresAt: row.expiresAt.toISOString(),
      revokedOlderCodes: replaced.count,
    });
    return { row, code, template };
  });

  const url = pairingUrl(req, created.code);
  const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return { code: formatPairingCode(created.code), url, qrSvg, pairingCode: toPairingCodeDto(created.row, created.template) };
}

/** Revokes an open code; devices paired with it stay. `count` 0 when it was not open any more. */
export async function revokePairingCode(workspace: Workspace, user: User, codeId: string): Promise<RevokeResult> {
  return runTx(async (tx) => {
    const code = await tx.devicePairingCode.findFirst({ where: { id: codeId, workspaceId: workspace.id }, select: { id: true, uses: true, maxUses: true } });
    if (!code) throw new ApiError(404, 'NOT_FOUND', 'Pairing code not found');
    const now = new Date();
    const { count } = await tx.devicePairingCode.updateMany({
      where: { id: codeId, workspaceId: workspace.id, revokedAt: null, expiresAt: { gt: now }, uses: { lt: code.maxUses } },
      data: { revokedAt: now },
    });
    if (count === 0) return { count: 0 };
    await createLog(tx, workspace.id, user.id, PAIRING_CODE_ENTITY, codeId, 'UPDATE', { revokedAt: null }, { revokedAt: now.toISOString(), uses: code.uses });
    return { count };
  });
}

/** The device of `deviceId` as DTO (after pairing this browser). */
export async function loadDeviceDto(workspaceId: string, deviceId: string): Promise<DeviceDto> {
  const device = await findDevice(prisma, workspaceId, deviceId);
  if (!device) throw new ApiError(404, 'NOT_FOUND', 'Device not found');
  return toDeviceDto(device);
}
