/**
 * The profiles a device offers in its picker (server only): of its bar, not archived, member profiles only while their
 * member belongs to the bar, and shown on this device by their stations (lib/devices/operatorRules.ts).
 */
import prisma from '../../prisma/prisma';
import type { ActiveDevice } from './deviceAuth';
import { isProfileOnDevice, isProfileUsable } from './operatorRules';

export interface DeviceProfileRow {
  id: string;
  displayName: string;
  color: string;
  lockedUntil: Date | null;
}

export async function loadDeviceProfiles(device: Pick<ActiveDevice, 'workspaceId' | 'stations'>): Promise<DeviceProfileRow[]> {
  const rows = await prisma.workspaceProfile.findMany({
    where: { workspaceId: device.workspaceId, archivedAt: null },
    select: {
      id: true,
      displayName: true,
      color: true,
      lockedUntil: true,
      isMemberProfile: true,
      stations: { select: { stationId: true } },
      linkedUser: { select: { workspaces: { where: { workspaceId: device.workspaceId }, select: { role: true } } } },
    },
  });
  const deviceStationIds = device.stations.map((entry) => entry.stationId);
  return rows
    .filter(
      (row) =>
        isProfileUsable({ archivedAt: null, isMemberProfile: row.isMemberProfile, memberRole: row.linkedUser?.workspaces[0]?.role ?? null }) &&
        isProfileOnDevice(
          row.stations.map((entry) => entry.stationId),
          deviceStationIds,
        ),
    )
    .map(({ id, displayName, color, lockedUntil }) => ({ id, displayName, color, lockedUntil }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
}
