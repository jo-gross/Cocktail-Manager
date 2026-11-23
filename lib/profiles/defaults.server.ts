/** Loads the device defaults of a bar ("Gerätestandards der Bar", lib/profiles/defaults.ts) with one query. Server only. */
import prisma from '../../prisma/prisma';
import type { Db } from '@lib/db/tx';
import { DEVICE_DEFAULT_SETTINGS, parseDeviceDefaults, type DeviceDefaults } from './defaults';

export async function loadDeviceDefaults(workspaceId: string, db: Db = prisma): Promise<DeviceDefaults> {
  const rows = await db.workspaceSetting.findMany({
    where: { workspaceId, setting: { in: [...DEVICE_DEFAULT_SETTINGS] } },
    select: { setting: true, value: true },
  });
  return parseDeviceDefaults(Object.fromEntries(rows.map((row) => [row.setting, row.value])));
}
