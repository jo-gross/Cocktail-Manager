import { describe, expect, it } from 'vitest';
import prisma from '../../../../prisma/prisma';
import { collectionHandler, itemHandler } from '@lib/api/v1/stations';
import { cloneHandler as cardCloneHandler, collectionHandler as cardsHandler, itemHandler as cardHandler } from '@lib/api/v1/cards';
import exportHandler from '@lib/backup/exportHandler';
import importHandler from '@lib/backup/importHandler';
import { callAs, dataOf, errorCodeOf, roleUser, seedTenantPair } from '@test/helpers/scenario';
import { seedApiKey, seedWorkspace } from '@test/helpers/dbFixtures';
import { seedCard, seedContent } from '@test/helpers/fixtures/g3';
import { MAX_STATIONS } from '@lib/stations/stationRules';
import { STATION_COLORS } from '@lib/stations/palette';
import type { StationDto } from '@lib/schemas/stations';
import type { CardDto } from '@lib/schemas/cards';
import type { BackupStructure } from '@lib/backup/backupStructure';

async function setup() {
  const pair = await seedTenantPair();
  const contentA = await seedContent(pair.a.workspace.id);
  const contentB = await seedContent(pair.b.workspace.id);
  return { ...pair, contentA, contentB };
}

function seedStation(workspaceId: string, name: string, sortOrder = 0) {
  return prisma.barStation.create({ data: { workspaceId, name, sortOrder } });
}

async function stationNames(workspaceId: string): Promise<string[]> {
  return (await prisma.barStation.findMany({ where: { workspaceId }, orderBy: { sortOrder: 'asc' } })).map((station) => station.name);
}

async function groupStationIds(groupId: string): Promise<string[]> {
  return (await prisma.cocktailCardGroupStation.findMany({ where: { groupId } })).map((row) => row.stationId).sort();
}

describe('stations v1 integration', () => {
  it('creates, lists, updates and deletes stations with audit logs', async () => {
    const { a } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };

    const created = await callAs(manager, collectionHandler, { method: 'POST', query, body: { name: '  Tresen ', color: STATION_COLORS.red } });
    expect(created.status).toBe(200);
    const station = dataOf<StationDto>(created);
    expect(station).toMatchObject({ name: 'Tresen', color: STATION_COLORS.red, sortOrder: 0, groupCount: 0 });

    const second = dataOf<StationDto>(await callAs(manager, collectionHandler, { method: 'POST', query, body: { name: 'Tiki' } }));
    expect(second).toMatchObject({ name: 'Tiki', color: null, sortOrder: 1 });

    const listed = await callAs(roleUser(a, 'USER'), collectionHandler, { method: 'GET', query });
    expect(listed.status).toBe(200);
    expect(dataOf<StationDto[]>(listed).map((entry) => entry.name)).toEqual(['Tresen', 'Tiki']);

    const updated = await callAs(manager, itemHandler, {
      method: 'PATCH',
      query: { ...query, stationId: station.id },
      body: { name: 'Bar', color: null },
    });
    expect(updated.status).toBe(200);
    expect(dataOf<StationDto>(updated)).toMatchObject({ id: station.id, name: 'Bar', color: null, sortOrder: 0 });

    // A PATCH without changes writes no audit entry.
    expect((await callAs(manager, itemHandler, { method: 'PATCH', query: { ...query, stationId: station.id }, body: {} })).status).toBe(200);

    const deleted = await callAs(manager, itemHandler, { method: 'DELETE', query: { ...query, stationId: station.id } });
    expect(deleted.status).toBe(200);
    expect(dataOf(deleted)).toEqual({ count: 1 });
    expect(await stationNames(a.workspace.id)).toEqual(['Tiki']);

    const logs = await prisma.auditLog.findMany({ where: { workspaceId: a.workspace.id, entityType: 'BarStation', entityId: station.id } });
    expect(logs.map((log) => log.action).sort()).toEqual(['CREATE', 'DELETE', 'UPDATE']);
    expect(logs.every((log) => log.userId === manager.user.id)).toBe(true);
    expect(logs.find((log) => log.action === 'CREATE')!.snapshot).toMatchObject({ name: 'Tresen', color: STATION_COLORS.red });
    expect(logs.find((log) => log.action === 'DELETE')!.snapshot).toMatchObject({ name: 'Bar', groupCount: 0 });
  });

  it('enforces roles and API-key scopes', async () => {
    const { a } = await setup();
    const query = { workspaceId: a.workspace.id };
    const owner = roleUser(a, 'OWNER').user;
    const station = await seedStation(a.workspace.id, 'Tresen');
    const itemQuery = { ...query, stationId: station.id };
    const user = roleUser(a, 'USER');

    expect((await callAs(user, collectionHandler, { method: 'POST', query, body: { name: 'Nope' } })).status).toBe(403);
    expect((await callAs(user, itemHandler, { method: 'PATCH', query: itemQuery, body: { name: 'Nope' } })).status).toBe(403);
    expect((await callAs(user, itemHandler, { method: 'DELETE', query: itemQuery })).status).toBe(403);
    expect((await callAs('anonymous', collectionHandler, { method: 'GET', query })).status).toBe(401);

    const readKey = { apiKeyJwt: (await seedApiKey(a.workspace.id, owner.id, ['STATIONS_READ'])).jwt };
    const updateKey = { apiKeyJwt: (await seedApiKey(a.workspace.id, owner.id, ['STATIONS_UPDATE'])).jwt };
    expect((await callAs(readKey, collectionHandler, { method: 'GET', query })).status).toBe(200);
    expect((await callAs(readKey, collectionHandler, { method: 'POST', query, body: { name: 'Nope' } })).status).toBe(403);
    expect((await callAs(readKey, itemHandler, { method: 'DELETE', query: itemQuery })).status).toBe(403);
    expect((await callAs(updateKey, collectionHandler, { method: 'GET', query })).status).toBe(403);
    expect((await callAs(updateKey, collectionHandler, { method: 'POST', query, body: { name: 'Key station' } })).status).toBe(200);
    expect((await callAs('master', itemHandler, { method: 'PATCH', query: itemQuery, body: { name: 'Master' } })).status).toBe(200);

    expect(await stationNames(a.workspace.id)).toEqual(['Master', 'Key station']);
  });

  it('validates name and colour', async () => {
    const { a } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };

    for (const body of [{ name: '   ' }, { name: 'x'.repeat(61) }, { name: 'Ok', color: '#123456' }, { name: 'Ok', color: 'red' }, {}]) {
      const result = await callAs(manager, collectionHandler, { method: 'POST', query, body });
      expect(result.status, JSON.stringify(body)).toBe(400);
    }
    expect((await callAs(manager, collectionHandler, { method: 'POST', query, body: { name: 'x'.repeat(60) } })).status).toBe(200);
    expect(await prisma.barStation.count({ where: { workspaceId: a.workspace.id } })).toBe(1);
  });

  it('keeps names unique per workspace ignoring case, also under concurrent requests', async () => {
    const { a, b } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        callAs(manager, collectionHandler, { method: 'POST', query, body: { name: index % 2 === 0 ? 'Tresen' : ' TRESEN ' } }),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 409, 409, 409, 409, 409, 409, 409]);
    expect(results.filter((result) => result.status === 409).every((result) => errorCodeOf(result) === 'STATION_NAME_TAKEN')).toBe(true);
    expect(await prisma.barStation.count({ where: { workspaceId: a.workspace.id } })).toBe(1);

    const tiki = dataOf<StationDto>(await callAs(manager, collectionHandler, { method: 'POST', query, body: { name: 'Tiki' } }));
    const rename = await callAs(manager, itemHandler, { method: 'PATCH', query: { ...query, stationId: tiki.id }, body: { name: 'tresen' } });
    expect(rename.status).toBe(409);
    expect(errorCodeOf(rename)).toBe('STATION_NAME_TAKEN');
    // Changing only the case of the own name is allowed.
    expect((await callAs(manager, itemHandler, { method: 'PATCH', query: { ...query, stationId: tiki.id }, body: { name: 'TIKI' } })).status).toBe(200);

    // Two concurrent renames to the same new name: one wins.
    const first = (await prisma.barStation.findFirstOrThrow({ where: { workspaceId: a.workspace.id, name: { not: 'TIKI' } } })).id;
    const renames = await Promise.all(
      [first, tiki.id].map((stationId) => callAs(manager, itemHandler, { method: 'PATCH', query: { ...query, stationId }, body: { name: 'Shots' } })),
    );
    expect(renames.map((result) => result.status).sort()).toEqual([200, 409]);

    // Another workspace may use the same name.
    expect(
      (await callAs(roleUser(b, 'MANAGER'), collectionHandler, { method: 'POST', query: { workspaceId: b.workspace.id }, body: { name: 'Tresen' } })).status,
    ).toBe(200);
  });

  it(`caps a workspace at ${MAX_STATIONS} stations, also under concurrent requests`, async () => {
    const { a } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };
    await prisma.barStation.createMany({
      data: Array.from({ length: MAX_STATIONS - 1 }, (_, index) => ({ workspaceId: a.workspace.id, name: `Station ${index}`, sortOrder: index })),
    });

    const results = await Promise.all(
      Array.from({ length: 4 }, (_, index) => callAs(manager, collectionHandler, { method: 'POST', query, body: { name: `Last ${index}` } })),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 409, 409, 409]);
    expect(results.filter((result) => result.status === 409).every((result) => errorCodeOf(result) === 'STATION_LIMIT_REACHED')).toBe(true);
    expect(await prisma.barStation.count({ where: { workspaceId: a.workspace.id } })).toBe(MAX_STATIONS);
  });

  it('moves a station to a position and keeps the order dense', async () => {
    const { a } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };
    const ids: Record<string, string> = {};
    for (const name of ['A', 'B', 'C', 'D']) {
      ids[name] = dataOf<StationDto>(await callAs(manager, collectionHandler, { method: 'POST', query, body: { name } })).id;
    }
    const move = (name: string, sortOrder: number) =>
      callAs(manager, itemHandler, { method: 'PATCH', query: { ...query, stationId: ids[name]! }, body: { sortOrder } });

    expect(dataOf<StationDto>(await move('D', 0)).sortOrder).toBe(0);
    expect(await stationNames(a.workspace.id)).toEqual(['D', 'A', 'B', 'C']);
    await move('D', 2);
    expect(await stationNames(a.workspace.id)).toEqual(['A', 'B', 'D', 'C']);
    // Beyond the end = last.
    expect(dataOf<StationDto>(await move('A', 40)).sortOrder).toBe(3);
    expect(await stationNames(a.workspace.id)).toEqual(['B', 'D', 'C', 'A']);

    await callAs(manager, itemHandler, { method: 'DELETE', query: { ...query, stationId: ids.D! } });
    const rows = await prisma.barStation.findMany({ where: { workspaceId: a.workspace.id }, orderBy: { sortOrder: 'asc' } });
    expect(rows.map((row) => [row.name, row.sortOrder])).toEqual([
      ['B', 0],
      ['C', 1],
      ['A', 2],
    ]);
  });

  it('removes the group assignments with the station and keeps the groups', async () => {
    const { a, contentA } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };
    const card = await seedCard(a.workspace.id, contentA.cocktail.id);
    const groupId = card.groups[0]!.id;
    const tresen = await seedStation(a.workspace.id, 'Tresen', 0);
    const tiki = await seedStation(a.workspace.id, 'Tiki', 1);
    await prisma.cocktailCardGroupStation.createMany({ data: [tresen, tiki].map((station) => ({ groupId, stationId: station.id })) });

    const listed = dataOf<StationDto[]>(await callAs(manager, collectionHandler, { method: 'GET', query }));
    expect(listed.map((station) => station.groupCount)).toEqual([1, 1]);

    expect((await callAs(manager, itemHandler, { method: 'DELETE', query: { ...query, stationId: tresen.id } })).status).toBe(200);
    expect(await groupStationIds(groupId)).toEqual([tiki.id]);
    expect(await prisma.cocktailCardGroup.count({ where: { id: groupId } })).toBe(1);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'BarStation', entityId: tresen.id, action: 'DELETE' } });
    expect(log.snapshot).toMatchObject({ name: 'Tresen', groupCount: 1 });
  });

  it('returns 404 for another workspace’s station and leaves it unchanged', async () => {
    const { a, b } = await setup();
    const stationB = await seedStation(b.workspace.id, 'B station');
    const query = { workspaceId: a.workspace.id, stationId: stationB.id };
    const owner = roleUser(a, 'OWNER');

    const results = [
      await callAs(owner, itemHandler, { method: 'PATCH', query, body: { name: 'Hijacked', sortOrder: 0 } }),
      await callAs(owner, itemHandler, { method: 'DELETE', query }),
      await callAs('master', itemHandler, { method: 'DELETE', query }),
    ];
    expect(results.map((result) => result.status)).toEqual([404, 404, 404]);
    expect(await prisma.barStation.findUnique({ where: { id: stationB.id } })).toEqual(stationB);
    expect(dataOf<StationDto[]>(await callAs(owner, collectionHandler, { method: 'GET', query: { workspaceId: a.workspace.id } }))).toEqual([]);
  });
});

describe('card groups and stations (integration)', () => {
  it('assigns stations on create and update; a missing stationIds keeps the assignment', async () => {
    const { a, contentA } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };
    const tresen = await seedStation(a.workspace.id, 'Tresen', 0);
    const tiki = await seedStation(a.workspace.id, 'Tiki', 1);
    const items = [{ cocktailId: contentA.cocktail.id, itemNumber: 0 }];

    const created = await callAs(manager, cardsHandler, {
      method: 'POST',
      query,
      body: {
        name: 'Summer',
        groups: [
          { name: 'Classics', groupNumber: 0, items, stationIds: [tresen.id, tiki.id, tresen.id] },
          { name: 'No station', groupNumber: 1, items },
        ],
      },
    });
    expect(created.status).toBe(200);
    const card = dataOf<CardDto>(created);
    const [classics, plain] = [...card.groups].sort((x, y) => x.groupNumber - y.groupNumber);
    expect(classics!.stationIds).toEqual([tresen.id, tiki.id].sort());
    // A group without stations has no `stationIds` (cards of bars without stations keep their shape).
    expect(plain).not.toHaveProperty('stationIds');

    const put = (groups: unknown[]) => callAs(manager, cardHandler, { method: 'PUT', query: { ...query, cardId: card.id }, body: { name: 'Summer', groups } });
    const stationsOf = (result: Awaited<ReturnType<typeof put>>, name: string) =>
      dataOf<CardDto>(result).groups.find((group) => group.name === name)?.stationIds;

    // Old clients do not send stationIds: kept groups keep their stations, new groups have none.
    const withoutStations = await put([
      { id: classics!.id, name: 'Classics', groupNumber: 0, items },
      { id: plain!.id, name: 'No station', groupNumber: 1, items },
      { name: 'New', groupNumber: 2, items },
    ]);
    expect(withoutStations.status).toBe(200);
    expect(stationsOf(withoutStations, 'Classics')).toEqual([tresen.id, tiki.id].sort());
    expect(stationsOf(withoutStations, 'No station')).toBeUndefined();
    expect(stationsOf(withoutStations, 'New')).toBeUndefined();
    expect(await groupStationIds(classics!.id)).toEqual([tresen.id, tiki.id].sort());

    // Sent stationIds replace the assignment; an empty list clears it.
    const replaced = await put([
      { id: classics!.id, name: 'Classics', groupNumber: 0, items, stationIds: [tiki.id] },
      { id: plain!.id, name: 'No station', groupNumber: 1, items, stationIds: [tresen.id] },
      { name: 'Newer', groupNumber: 2, items, stationIds: [tresen.id] },
    ]);
    expect(stationsOf(replaced, 'Classics')).toEqual([tiki.id]);
    expect(stationsOf(replaced, 'No station')).toEqual([tresen.id]);
    expect(stationsOf(replaced, 'Newer')).toEqual([tresen.id]);

    const cleared = await put([{ id: classics!.id, name: 'Classics', groupNumber: 0, items, stationIds: [] }]);
    expect(stationsOf(cleared, 'Classics')).toBeUndefined();
    // Rows of the removed groups went with them.
    expect(await prisma.cocktailCardGroupStation.count({ where: { station: { workspaceId: a.workspace.id } } })).toBe(0);

    const get = await callAs(roleUser(a, 'USER'), cardHandler, { method: 'GET', query: { ...query, cardId: card.id } });
    expect(dataOf<CardDto>(get).groups.map((group) => group.stationIds)).toEqual([undefined]);
  });

  it('writes the station names into the card audit log', async () => {
    const { a, contentA } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const tresen = await seedStation(a.workspace.id, 'Tresen');
    const card = await seedCard(a.workspace.id, contentA.cocktail.id);
    const group = card.groups[0]!;

    const result = await callAs(manager, cardHandler, {
      method: 'PUT',
      query: { workspaceId: a.workspace.id, cardId: card.id },
      body: {
        name: card.name,
        groups: [{ id: group.id, name: group.name, groupNumber: 0, items: [{ cocktailId: contentA.cocktail.id }], stationIds: [tresen.id] }],
      },
    });
    expect(result.status).toBe(200);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'CocktailCard', entityId: card.id, action: 'UPDATE' } });
    expect((log.snapshot as { groups: Array<{ stations?: string[] }> }).groups[0]!.stations).toEqual(['Tresen']);
  });

  it('refuses station ids of another workspace (400) without writing', async () => {
    const { a, b, contentA } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const query = { workspaceId: a.workspace.id };
    const own = await seedStation(a.workspace.id, 'Own');
    const foreign = await seedStation(b.workspace.id, 'Foreign');
    const items = [{ cocktailId: contentA.cocktail.id }];

    for (const stationIds of [[foreign.id], [own.id, foreign.id], ['no-such-station']]) {
      const create = await callAs(manager, cardsHandler, { method: 'POST', query, body: { name: 'Bad', groups: [{ name: 'G', items, stationIds }] } });
      expect(create.status).toBe(400);
      expect(errorCodeOf(create)).toBe('INVALID_REFERENCE');
    }
    expect(await prisma.cocktailCard.count({ where: { workspaceId: a.workspace.id } })).toBe(0);

    const card = await seedCard(a.workspace.id, contentA.cocktail.id);
    const group = card.groups[0]!;
    await prisma.cocktailCardGroupStation.create({ data: { groupId: group.id, stationId: own.id } });
    for (const caller of [manager, 'master'] as const) {
      const update = await callAs(caller, cardHandler, {
        method: 'PUT',
        query: { ...query, cardId: card.id },
        body: { name: 'Changed', groups: [{ id: group.id, name: 'Changed', items, stationIds: [foreign.id] }] },
      });
      expect(update.status).toBe(400);
      expect(errorCodeOf(update)).toBe('INVALID_REFERENCE');
    }
    expect((await prisma.cocktailCard.findUniqueOrThrow({ where: { id: card.id } })).name).toBe(card.name);
    expect(await groupStationIds(group.id)).toEqual([own.id]);
    expect(await prisma.cocktailCardGroupStation.count({ where: { stationId: foreign.id } })).toBe(0);
  });

  it('copies the assignments when a card is cloned', async () => {
    const { a, contentA } = await setup();
    const manager = roleUser(a, 'MANAGER');
    const tresen = await seedStation(a.workspace.id, 'Tresen');
    const card = await seedCard(a.workspace.id, contentA.cocktail.id);
    await prisma.cocktailCardGroupStation.create({ data: { groupId: card.groups[0]!.id, stationId: tresen.id } });

    const cloned = await callAs(manager, cardCloneHandler, { method: 'POST', query: { workspaceId: a.workspace.id, cardId: card.id }, body: { name: 'Copy' } });
    expect(cloned.status).toBe(200);
    const clone = dataOf<CardDto>(cloned);
    expect(clone.groups[0]!.id).not.toBe(card.groups[0]!.id);
    expect(clone.groups[0]!.stationIds).toEqual([tresen.id]);
    expect(await groupStationIds(card.groups[0]!.id)).toEqual([tresen.id]);
  });
});

describe('stations in backups (integration)', () => {
  async function seedBar() {
    const { a, contentA } = await setup();
    const card = await seedCard(a.workspace.id, contentA.cocktail.id, 'Card');
    const second = await prisma.cocktailCardGroup.create({ data: { name: 'Group 2', groupNumber: 1, cocktailCardId: card.id } });
    const tresen = await prisma.barStation.create({ data: { workspaceId: a.workspace.id, name: 'Tresen', color: STATION_COLORS.blue, sortOrder: 0 } });
    const tiki = await prisma.barStation.create({ data: { workspaceId: a.workspace.id, name: 'Tiki', sortOrder: 1 } });
    await prisma.cocktailCardGroupStation.createMany({
      data: [
        { groupId: card.groups[0]!.id, stationId: tresen.id },
        { groupId: card.groups[0]!.id, stationId: tiki.id },
        { groupId: second.id, stationId: tiki.id },
      ],
    });
    const exported = await callAs(roleUser(a, 'ADMIN'), exportHandler, { method: 'GET', query: { workspaceId: a.workspace.id } });
    expect(exported.status).toBe(200);
    const target = await seedWorkspace({ name: 'Import target', users: [{ role: 'ADMIN' }] });
    return { a, backup: exported.json as BackupStructure, target, admin: target.users[0]! };
  }

  const importInto = (caller: Parameters<typeof callAs>[0], workspaceId: string, backup: unknown) =>
    callAs(caller, importHandler, { method: 'POST', query: { workspaceId }, body: JSON.stringify(backup) });

  async function assignmentsByName(workspaceId: string) {
    const groups = await prisma.cocktailCardGroup.findMany({
      where: { cocktailCard: { workspaceId } },
      orderBy: { groupNumber: 'asc' },
      include: { stations: { include: { station: true } } },
    });
    return groups.map((group) => [group.name, group.stations.map((entry) => entry.station.name).sort()]);
  }

  it('round trip: stations and assignments are exported and imported with new ids', async () => {
    const { a, backup, target, admin } = await seedBar();
    expect(backup.barStations?.map((station) => station.name)).toEqual(['Tresen', 'Tiki']);
    expect(backup.cocktailCardGroupStations).toHaveLength(3);

    expect((await importInto(admin, target.workspace.id, backup)).status).toBe(200);

    const stations = await prisma.barStation.findMany({ where: { workspaceId: target.workspace.id }, orderBy: { sortOrder: 'asc' } });
    expect(stations.map((station) => [station.name, station.color, station.sortOrder])).toEqual([
      ['Tresen', STATION_COLORS.blue, 0],
      ['Tiki', null, 1],
    ]);
    const sourceIds = new Set(backup.barStations!.map((station) => station.id));
    expect(stations.some((station) => sourceIds.has(station.id))).toBe(false);
    expect(await assignmentsByName(target.workspace.id)).toEqual(await assignmentsByName(a.workspace.id));
    expect(await assignmentsByName(target.workspace.id)).toEqual([
      ['Group 1', ['Tiki', 'Tresen']],
      ['Group 2', ['Tiki']],
    ]);
    // The source workspace is untouched.
    expect(await prisma.barStation.count({ where: { workspaceId: a.workspace.id } })).toBe(2);
  });

  it('reuses a station of the same name and appends new ones', async () => {
    const { backup, target, admin } = await seedBar();
    const existing = await prisma.barStation.create({ data: { workspaceId: target.workspace.id, name: 'tiki', color: STATION_COLORS.green, sortOrder: 0 } });

    expect((await importInto(admin, target.workspace.id, backup)).status).toBe(200);

    const stations = await prisma.barStation.findMany({ where: { workspaceId: target.workspace.id }, orderBy: { sortOrder: 'asc' } });
    expect(stations.map((station) => [station.name, station.color, station.sortOrder])).toEqual([
      ['tiki', STATION_COLORS.green, 0],
      ['Tresen', STATION_COLORS.blue, 1],
    ]);
    expect(stations[0]!.id).toBe(existing.id);
    expect(await assignmentsByName(target.workspace.id)).toEqual([
      ['Group 1', ['Tresen', 'tiki']],
      ['Group 2', ['tiki']],
    ]);
  });

  it('imports an older backup without stations as before', async () => {
    const { backup, target, admin } = await seedBar();
    const { barStations: _stations, cocktailCardGroupStations: _assignments, ...oldBackup } = backup;

    expect((await importInto(admin, target.workspace.id, oldBackup)).status).toBe(200);
    expect(await prisma.barStation.count({ where: { workspaceId: target.workspace.id } })).toBe(0);
    expect(await assignmentsByName(target.workspace.id)).toEqual([
      ['Group 1', []],
      ['Group 2', []],
    ]);
  });

  it('drops unknown colours and assignments with unknown ids, and rejects invalid stations', async () => {
    const { backup, target, admin } = await seedBar();
    const edited = {
      ...backup,
      barStations: backup.barStations!.map((station) => ({ ...station, color: '#123456', workspaceId: 'someone-else' })),
      cocktailCardGroupStations: [
        ...backup.cocktailCardGroupStations!,
        { groupId: 'unknown-group', stationId: backup.barStations![0]!.id },
        { groupId: backup.cocktailCardGroup[0]!.id, stationId: 'unknown-station' },
      ],
    };
    expect((await importInto(admin, target.workspace.id, edited)).status).toBe(200);
    const stations = await prisma.barStation.findMany({ where: { workspaceId: target.workspace.id } });
    expect(stations.map((station) => station.color)).toEqual([null, null]);
    expect(stations.every((station) => station.workspaceId === target.workspace.id)).toBe(true);
    expect(await prisma.cocktailCardGroupStation.count({ where: { station: { workspaceId: target.workspace.id } } })).toBe(3);

    const other = await seedWorkspace({ name: 'Other target', users: [{ role: 'ADMIN' }] });
    for (const barStations of [
      [{ id: 's', name: 'x'.repeat(61) }],
      [{ id: 's', name: '  ' }],
      Array.from({ length: MAX_STATIONS + 1 }, (_, index) => ({ id: `s${index}`, name: `S ${index}` })),
    ]) {
      const result = await importInto(other.users[0]!, other.workspace.id, { ...backup, barStations });
      expect(result.status).toBe(400);
      expect(errorCodeOf(result)).toBe('VALIDATION_ERROR');
    }
    const duplicateId = await importInto(other.users[0]!, other.workspace.id, { barStations: [1, 2].map((n) => ({ id: 's', name: `S ${n}` })) });
    expect(errorCodeOf(duplicateId)).toBe('INVALID_REFERENCE');
    expect(await prisma.cocktailCard.count({ where: { workspaceId: other.workspace.id } })).toBe(0);
  });

  it(`rolls back the whole import when it would exceed ${MAX_STATIONS} stations`, async () => {
    const { backup, target, admin } = await seedBar();
    await prisma.barStation.createMany({
      data: Array.from({ length: MAX_STATIONS - 1 }, (_, index) => ({ workspaceId: target.workspace.id, name: `Station ${index}`, sortOrder: index })),
    });
    const result = await importInto(admin, target.workspace.id, backup);
    expect(result.status).toBe(409);
    expect(errorCodeOf(result)).toBe('STATION_LIMIT_REACHED');
    expect(await prisma.barStation.count({ where: { workspaceId: target.workspace.id } })).toBe(MAX_STATIONS - 1);
    expect(await prisma.cocktailCard.count({ where: { workspaceId: target.workspace.id } })).toBe(0);
  });
});
