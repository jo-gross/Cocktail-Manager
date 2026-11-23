/**
 * Version-agnostic business logic for bar stations (v1). Every lookup and write is scoped by `workspaceId`.
 *
 * All writes take the `stations` workspace lock first: the name uniqueness (ignoring case), the cap of
 * `MAX_STATIONS` and the dense `sortOrder` (0…n-1) are read-then-write rules. State changes write a `BarStation`
 * audit log in the same transaction. Changing or deleting a station notifies the bar devices of the workspace, which
 * show its name and colour and filter by it.
 */
import prisma from '../../../prisma/prisma';
import { createLog } from '@lib/auditLog';
import { ApiError } from '@lib/http/ApiError';
import { lockWorkspaceScope, runTx, type Db, type Tx } from '@lib/db/tx';
import { notifyDeviceEvent } from '@lib/events/notify';
import { MAX_STATIONS, stationNameKey } from '@lib/stations/stationRules';
import type { Prisma, User, Workspace } from '@generated/prisma/client';
import type { DeletionResult } from '@lib/schemas/common';
import type { StationCreateInput, StationDto, StationUpdateInput } from '@lib/schemas/stations';

export const STATIONS_LOCK = 'stations';

const stationInclude = { _count: { select: { groups: true } } } satisfies Prisma.BarStationInclude;
type StationRow = Prisma.BarStationGetPayload<{ include: typeof stationInclude }>;

const stationOrder = [{ sortOrder: 'asc' }, { id: 'asc' }] satisfies Prisma.BarStationOrderByWithRelationInput[];

function toStationDto(station: StationRow): StationDto {
  return { id: station.id, name: station.name, color: station.color, sortOrder: station.sortOrder, groupCount: station._count.groups };
}

function auditSnapshot(station: Pick<StationRow, 'name' | 'color' | 'sortOrder'>): Record<string, unknown> {
  return { name: station.name, color: station.color, sortOrder: station.sortOrder };
}

function findStations(db: Db, workspaceId: string): Promise<StationRow[]> {
  return db.barStation.findMany({ where: { workspaceId }, include: stationInclude, orderBy: stationOrder });
}

function assertNameFree(stations: Array<{ id: string; name: string }>, name: string, ownId?: string): void {
  const key = stationNameKey(name);
  if (stations.some((station) => station.id !== ownId && stationNameKey(station.name) === key)) {
    throw new ApiError(409, 'STATION_NAME_TAKEN', 'A station with this name already exists');
  }
}

/** Writes the positions 0…n-1 in the given order (only rows whose position changed). */
async function writeOrder(tx: Tx, workspaceId: string, ordered: Array<{ id: string; sortOrder: number }>): Promise<void> {
  for (const [index, station] of ordered.entries()) {
    if (station.sortOrder !== index) await tx.barStation.update({ where: { id: station.id, workspaceId }, data: { sortOrder: index } });
  }
}

export async function listStations(workspace: Workspace): Promise<StationDto[]> {
  return (await findStations(prisma, workspace.id)).map(toStationDto);
}

export async function createStation(workspace: Workspace, user: User, input: StationCreateInput): Promise<StationDto> {
  const created = await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, STATIONS_LOCK);
    const stations = await findStations(tx, workspace.id);
    if (stations.length >= MAX_STATIONS) {
      throw new ApiError(409, 'STATION_LIMIT_REACHED', `A workspace can have at most ${MAX_STATIONS} stations`);
    }
    assertNameFree(stations, input.name);

    const station = await tx.barStation.create({
      data: { workspaceId: workspace.id, name: input.name, color: input.color ?? null, sortOrder: stations.length },
      include: stationInclude,
    });
    await createLog(tx, workspace.id, user.id, 'BarStation', station.id, 'CREATE', null, auditSnapshot(station));
    return station;
  });
  return toStationDto(created);
}

export async function updateStation(workspace: Workspace, user: User, stationId: string, input: StationUpdateInput): Promise<StationDto> {
  const updated = await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, STATIONS_LOCK);
    const stations = await findStations(tx, workspace.id);
    const before = stations.find((station) => station.id === stationId);
    if (!before) throw new ApiError(404, 'NOT_FOUND', 'Station not found');
    if (input.name !== undefined) assertNameFree(stations, input.name, stationId);

    if (input.name !== undefined || input.color !== undefined) {
      await tx.barStation.update({ where: { id: stationId, workspaceId: workspace.id }, data: { name: input.name, color: input.color } });
    }
    if (input.sortOrder !== undefined) {
      const others = stations.filter((station) => station.id !== stationId);
      const position = Math.min(input.sortOrder, others.length);
      await writeOrder(tx, workspace.id, [...others.slice(0, position), before, ...others.slice(position)]);
    }

    const after = await tx.barStation.findFirstOrThrow({ where: { id: stationId, workspaceId: workspace.id }, include: stationInclude });
    await createLog(tx, workspace.id, user.id, 'BarStation', stationId, 'UPDATE', auditSnapshot(before), auditSnapshot(after));
    await notifyDeviceEvent(tx, workspace.id, null);
    return after;
  });
  return toStationDto(updated);
}

/** The group assignments go with the station (FK cascade); the remaining stations close the gap in the order. */
export async function deleteStation(workspace: Workspace, user: User, stationId: string): Promise<DeletionResult> {
  await runTx(async (tx) => {
    await lockWorkspaceScope(tx, workspace.id, STATIONS_LOCK);
    const stations = await findStations(tx, workspace.id);
    const before = stations.find((station) => station.id === stationId);
    if (!before) throw new ApiError(404, 'NOT_FOUND', 'Station not found');

    await tx.barStation.delete({ where: { id: stationId, workspaceId: workspace.id } });
    await writeOrder(
      tx,
      workspace.id,
      stations.filter((station) => station.id !== stationId),
    );
    await createLog(tx, workspace.id, user.id, 'BarStation', stationId, 'DELETE', { ...auditSnapshot(before), groupCount: before._count.groups }, null);
    await notifyDeviceEvent(tx, workspace.id, null);
  });
  return { count: 1 };
}
