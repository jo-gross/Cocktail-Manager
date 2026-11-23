/**
 * Device names for attribution in queue entries, bookings and audit entries (server only).
 *
 * The rows only carry the device id. Names are loaded with one query, and only when a row references a device:
 * a Prisma `include` would query the device table for every read, also in bars without devices.
 */
import type { Db } from '@lib/db/tx';

export type DeviceNames = ReadonlyMap<string, string>;

export const NO_DEVICE_NAMES: DeviceNames = new Map();

/** Names of the given devices of the workspace (revoked devices included: they stay the origin of their entries). */
export async function loadDeviceNames(db: Db, workspaceId: string, ids: Iterable<string | null | undefined>): Promise<DeviceNames> {
  const unique = [...new Set([...ids].filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (unique.length === 0) return NO_DEVICE_NAMES;
  const rows = await db.workspaceDevice.findMany({ where: { id: { in: unique }, workspaceId }, select: { id: true, name: true } });
  return new Map(rows.map((row) => [row.id, row.name]));
}
