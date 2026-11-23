/**
 * Audit entries of bar devices and pairing codes (server only). Entity types `WorkspaceDevice` and
 * `DevicePairingCode`; the author is a person (`userId`) or the device itself (`deviceId`: pairing, unpairing).
 * Tokens and codes are never part of an entry.
 */
import { createLog } from '@lib/auditLog';
import type { Db } from '@lib/db/tx';
import type { Actor } from '@lib/http/requestAuth';
import type { DeviceTemplate } from '@lib/schemas/devices';

export const DEVICE_ENTITY = 'WorkspaceDevice';
export const PAIRING_CODE_ENTITY = 'DevicePairingCode';

/** Why a device was revoked (stored in its audit entry). */
export type DeviceRevocationReason = 'revoked' | 'revoked all' | 'unpaired' | 'paired again';

/** Snapshot of a device configuration (station names for readability). */
export function deviceAuditSnapshot(
  device: Omit<DeviceTemplate, 'stationIds'> & { stations: string[] },
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name: device.name,
    stations: device.stations,
    baseAccess: device.baseAccess,
    requireOperator: device.requireOperator,
    maxRole: device.maxRole,
    groupMode: device.groupMode,
    allowShowAll: device.allowShowAll,
    queueFilter: device.queueFilter,
    autoLockSeconds: device.autoLockSeconds,
    language: device.language,
    theme: device.theme,
    keepAwake: device.keepAwake,
    ...extra,
  };
}

export async function auditDeviceRevocation(
  db: Db,
  workspaceId: string,
  actor: Actor,
  device: { id: string; name: string },
  reason: DeviceRevocationReason,
  revokedAt: Date,
): Promise<void> {
  await createLog(
    db,
    workspaceId,
    actor,
    DEVICE_ENTITY,
    device.id,
    'UPDATE',
    { name: device.name, revokedAt: null },
    {
      name: device.name,
      revokedAt: revokedAt.toISOString(),
      reason,
    },
  );
}
