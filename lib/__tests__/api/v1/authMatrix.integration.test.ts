import { describe, it, expect } from 'vitest';
import type { Permission, Role } from '@generated/prisma/client';
import { flattenOperations, type FlatOperation } from '@lib/openapi/flattenOperations';
import { PERMISSION_NAMES } from '@lib/schemas/permissions';
import { handlerBindings } from '@test/helpers/handlerBindings';
import { invokeHandler, type HandlerResult } from '@test/helpers/invokeHandler';
import { requestOptionsForOperation } from '@test/helpers/requestBuilder';
import { asMasterKey, bearerToken, minimumRequiredRole, roleBelowMinimum, sessionCookie } from '@test/helpers/authFixtures';
import { findUserByRole, seedApiKey, seedWorkspace } from '@test/helpers/dbFixtures';
import { deviceCookie, seedDevice } from '@test/helpers/devices';
import { operatorCookies, seedOperatorSession, seedProfile } from '@test/helpers/profiles';
import { deviceTierAllows, type DeviceAccessLevel, type DeviceTier } from '@lib/devices/access';
import prisma from '../../../../prisma/prisma';
import usersHandler from '../../../../pages/api/users/index';
import workspaceRequestsHandler from '../../../../pages/api/users/workspace-requests';

/**
 * Expectations are derived from the specs (flattenOperations), never hardcoded per route, so the
 * matrix follows permission/role changes automatically. Each test collects every mismatch and
 * asserts the list is empty, so a failure names all offending operations at once.
 */

const label = (op: FlatOperation) => `${op.method} ${op.basePath}`;

async function workspaceOperations(): Promise<FlatOperation[]> {
  return (await flattenOperations()).filter((op) => op.basePath.includes('{workspaceId}'));
}

function bindingFor(op: FlatOperation) {
  return handlerBindings.find((b) => b.apiDoc.basePath === op.basePath && op.method in b.apiDoc.operations);
}

function call(op: FlatOperation, workspaceId: string, headers: Record<string, string>): Promise<HandlerResult> {
  const binding = bindingFor(op);
  if (!binding) throw new Error(`No handler binding for ${label(op)}`);
  return invokeHandler(binding.handler, requestOptionsForOperation(op, { headers, query: { workspaceId } }));
}

function describeResult(result: HandlerResult): string {
  return `${result.status} ${JSON.stringify(result.json)?.slice(0, 160)}`;
}

describe('v1 auth matrix (integration)', () => {
  it('has a handler binding for every workspace operation', async () => {
    const missing = (await workspaceOperations()).filter((op) => !bindingFor(op)).map(label);
    expect(missing).toEqual([]);
  });

  it('every workspace operation requires an API-key permission unless it is session-only', async () => {
    const open = (await workspaceOperations()).filter((op) => op.spec.permission === null && !op.spec.sessionOnly).map(label);
    expect(open).toEqual([]);
  });

  it('write operations never accept a *_READ scope', async () => {
    const offending = (await workspaceOperations())
      .filter((op) => op.method !== 'GET' && op.spec.permission?.endsWith('_READ'))
      // Exception: exports are reads that take their selection as a POST body.
      .filter((op) => !(op.method === 'POST' && op.basePath.includes('/export/')))
      .map((op) => `${label(op)} (${op.spec.permission})`);
    expect(offending).toEqual([]);
  });

  it('returns 401 for every workspace operation without credentials', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const failures: string[] = [];

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op)) continue;
      const result = await call(op, seeded.workspace.id, {});
      if (result.status !== 401) failures.push(`${label(op)} → ${describeResult(result)}`);
    }

    expect(failures).toEqual([]);
  });

  it('returns 403 for every operation when the session role is below the minimum', async () => {
    const seeded = await seedWorkspace({ users: (['USER', 'MANAGER', 'ADMIN', 'OWNER'] as Role[]).map((role) => ({ role })) });
    const failures: string[] = [];
    let checked = 0;

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op)) continue;
      const below = roleBelowMinimum(op.spec.roles);
      if (!below) continue;
      checked++;
      const result = await call(op, seeded.workspace.id, sessionCookie(findUserByRole(seeded, below).sessionToken));
      if (result.status !== 403) failures.push(`${label(op)} as ${below} (min ${minimumRequiredRole(op.spec.roles)}) → ${describeResult(result)}`);
    }

    expect(checked).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });

  it('returns 403 for every operation when the API key has every permission except the required one', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const owner = findUserByRole(seeded, 'OWNER');
    const failures: string[] = [];
    const keys = new Map<Permission, string>();

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || !op.spec.permission || op.spec.sessionOnly) continue;
      const required = op.spec.permission;
      if (!keys.has(required)) {
        const others = (PERMISSION_NAMES as Permission[]).filter((permission) => permission !== required);
        keys.set(required, (await seedApiKey(seeded.workspace.id, owner.user.id, others, `all-but-${required}`)).jwt);
      }
      const result = await call(op, seeded.workspace.id, bearerToken(keys.get(required)!));
      if (result.status !== 403) failures.push(`${label(op)} without ${required} → ${describeResult(result)}`);
    }

    expect(failures).toEqual([]);
  });

  it('passes authorization for every operation when the API key has exactly the required permission', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'ADMIN' }] });
    const admin = findUserByRole(seeded, 'ADMIN');
    const failures: string[] = [];
    const keys = new Map<Permission, string>();

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || !op.spec.permission || op.spec.sessionOnly) continue;
      const required = op.spec.permission;
      if (!keys.has(required)) keys.set(required, (await seedApiKey(seeded.workspace.id, admin.user.id, [required], `only-${required}`)).jwt);
      const result = await call(op, seeded.workspace.id, bearerToken(keys.get(required)!));
      // Placeholder ids/bodies make handlers answer 400/404 — anything but an auth rejection is fine.
      const authRejected = result.status === 401 || (result.status === 403 && /permission|not permitted|not valid/i.test(JSON.stringify(result.json)));
      if (authRejected) failures.push(`${label(op)} with ${required} → ${describeResult(result)}`);
    }

    expect(failures).toEqual([]);
  });

  it('rejects workspace API keys and the master key for every sessionOnly operation', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const owner = findUserByRole(seeded, 'OWNER');
    const allPermissions = await seedApiKey(seeded.workspace.id, owner.user.id, PERMISSION_NAMES as Permission[]);
    const failures: string[] = [];
    let checked = 0;

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || !op.spec.sessionOnly) continue;
      checked++;
      for (const [who, headers] of [
        ['api key', bearerToken(allPermissions.jwt)],
        ['master key', asMasterKey()],
      ] as const) {
        const result = await call(op, seeded.workspace.id, headers);
        if (result.status !== 401) failures.push(`${label(op)} with ${who} → ${describeResult(result)}`);
      }
    }

    expect(checked).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });

  it('allows the master key for non-sessionOnly workspace read operations', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'USER' }] });
    const failures: string[] = [];

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || op.spec.sessionOnly || op.method !== 'GET') continue;
      const result = await call(op, seeded.workspace.id, asMasterKey());
      if (result.status === 401 || result.status === 403) failures.push(`${label(op)} → ${describeResult(result)}`);
    }

    expect(failures).toEqual([]);
  });

  it('rejects an API key of another workspace for every operation with a permission', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const other = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const foreignKey = await seedApiKey(other.workspace.id, findUserByRole(other, 'OWNER').user.id, PERMISSION_NAMES as Permission[]);
    const failures: string[] = [];

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || !op.spec.permission || op.spec.sessionOnly) continue;
      const result = await call(op, seeded.workspace.id, bearerToken(foreignKey.jwt));
      if (result.status !== 403) failures.push(`${label(op)} → ${describeResult(result)}`);
    }

    expect(failures).toEqual([]);
  });

  it('rejects everything but the master key for every master operation (instance API, template admin)', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const owner = findUserByRole(seeded, 'OWNER');
    const allPermissions = await seedApiKey(seeded.workspace.id, owner.user.id, PERMISSION_NAMES as Permission[]);
    const device = await seedDevice(seeded.workspace.id);
    const operations = (await flattenOperations()).filter((op) => op.spec.auth === 'master');
    const failures: string[] = [];

    for (const op of operations) {
      const binding = bindingFor(op);
      if (!binding) {
        failures.push(`${label(op)} → no handler binding`);
        continue;
      }
      for (const [who, headers] of [
        ['no credentials', {}],
        ['wrong master key', bearerToken('ck_master_wrong')],
        ['owner session', sessionCookie(owner.sessionToken)],
        ['workspace api key', bearerToken(allPermissions.jwt)],
        ['bar device', deviceCookie(device.token)],
      ] as const) {
        const result = await invokeHandler(binding.handler, requestOptionsForOperation(op, { headers: { ...headers } }));
        if (result.status !== 401) failures.push(`${label(op)} with ${who} → ${describeResult(result)}`);
      }
    }

    expect(operations.some((op) => op.v1Path.startsWith('/api/v1/instance'))).toBe(true);
    expect(failures).toEqual([]);
  });

  it('GET /me returns 401 without API key', async () => {
    const binding = handlerBindings.find((b) => b.apiDoc.basePath === '/me');
    expect(binding).toBeDefined();

    const result = await invokeHandler(binding!.handler, { method: 'GET' });
    expect(result.status).toBe(401);
    expect(result.json).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('GET /me returns 200 with master key', async () => {
    const binding = handlerBindings.find((b) => b.apiDoc.basePath === '/me');
    const result = await invokeHandler(binding!.handler, { method: 'GET', headers: asMasterKey() });

    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ data: { isMaster: true } });
  });

  it('GET /me reports the permissions stored in the database, not the token claims', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'ADMIN' }] });
    const admin = findUserByRole(seeded, 'ADMIN');
    const key = await seedApiKey(seeded.workspace.id, admin.user.id, ['GLASSES_READ']);
    const { default: prisma } = await import('../../../../prisma/prisma');
    await prisma.apiKeyPermission.create({ data: { apiKeyId: key.recordId, permission: 'GLASSES_CREATE' } });

    const binding = handlerBindings.find((b) => b.apiDoc.basePath === '/me');
    const result = await invokeHandler(binding!.handler, { method: 'GET', headers: bearerToken(key.jwt) });

    expect(result.status).toBe(200);
    expect((result.json as { data: { permissions: string[] } }).data.permissions.sort()).toEqual(['GLASSES_CREATE', 'GLASSES_READ']);
  });
});

/**
 * Bar devices (docs/DEVICES.md): the `cm-device` cookie only counts for operations with a `device` tier, in the
 * device's own workspace, at its tier. Everything else answers as for an anonymous caller.
 */
describe('v1 auth matrix: bar devices (integration)', () => {
  /** The stream stays open for a caller it accepts; it is covered in devices.integration.test.ts. */
  const isStream = (op: FlatOperation) => op.basePath === '/workspaces/{workspaceId}/events';

  it('documents the device tier of every operation it applies to (docs/DEVICES.md); all others refuse devices', async () => {
    const tiers = Object.fromEntries((await flattenOperations()).filter((op) => op.spec.device).map((op) => [label(op), op.spec.device]));
    const W = '/workspaces/{workspaceId}';
    const read = [
      'GET announcements',
      'GET cards',
      'GET cards/{cardId}',
      'GET cocktails',
      'GET cocktails/{cocktailId}',
      'GET cocktails/{cocktailId}/image',
      'GET cocktails/{cocktailId}/ratings',
      'GET entitlement',
      'GET events',
      'GET garnishes',
      'GET garnishes/{garnishId}',
      'GET garnishes/{garnishId}/image',
      'GET glasses',
      'GET glasses/{glassId}',
      'GET glasses/{glassId}/image',
      'GET guest-menus/active/extras',
      'GET ingredients',
      'GET ingredients/{ingredientId}',
      'GET ingredients/{ingredientId}/image',
      'GET queue',
      'GET stations',
      'GET translations',
      'GET units',
      'GET units/conversions',
    ];
    // Queueing, with the targets new entries can go to ("Für").
    const order = ['POST queue/add', 'GET queue/targets'];
    const bar = [
      'PUT queue/{queueItemId}',
      'POST queue/remove',
      'POST statistics/cocktails/add',
      'GET statistics/own-bookings',
      // "Heute aus" (decided after stage D3).
      'PUT cocktails/{cocktailId}/availability',
    ];
    // Content of a MANAGER (docs/plans/DEVICE-ACCESS-PLAN.md §4.4) up to the role MANAGER: never deleting content
    // (ADMIN), units and actions (ADMIN), exports, imports, settings, members, keys, devices, profiles or the signage key.
    const manage = [
      // Cocktails
      'POST cocktails',
      'PUT cocktails/{cocktailId}',
      'PUT cocktails/{cocktailId}/archive',
      'PUT cocktails/{cocktailId}/unarchive',
      'POST cocktails/{cocktailId}/clone',
      'GET cocktails/check',
      'GET cocktails/{cocktailId}/guest-info',
      // Ingredients, glasses, garnishes, allergens
      'POST ingredients',
      'PUT ingredients/{ingredientId}',
      'POST ingredients/{ingredientId}/clone',
      'GET ingredients/{ingredientId}/references',
      'GET ingredients/check',
      'POST glasses',
      'PUT glasses/{glassId}',
      'POST glasses/{glassId}/clone',
      'GET glasses/{glassId}/references',
      'GET glasses/check',
      'POST garnishes',
      'PUT garnishes/{garnishId}',
      'POST garnishes/{garnishId}/clone',
      'GET garnishes/check',
      'GET guest-info/overview',
      'PUT guest-info/bulk',
      // Ice, actions (read), tags, translations of the content
      'GET ice',
      'POST ice',
      'GET ice/{iceId}',
      'PUT ice/{iceId}',
      'GET actions',
      'GET tags',
      'GET tags/categories',
      'POST tags/categories',
      'PUT tags/categories',
      'PUT tags/categories/{categoryId}',
      'DELETE tags/categories/{categoryId}',
      'POST tags/categories/defaults',
      'GET tags/definitions',
      'PUT tags/definitions',
      'GET translations/content',
      'PUT translations/content',
      // Cards (with the stations of their groups), stations
      'POST cards',
      'PUT cards/{cardId}',
      'PUT cards/{cardId}/archive',
      'PUT cards/{cardId}/unarchive',
      'POST cards/{cardId}/clone',
      'POST stations',
      'PATCH stations/{stationId}',
      'DELETE stations/{stationId}',
      // Calculations
      'GET calculations',
      'POST calculations',
      'GET calculations/{calculationId}',
      'PUT calculations/{calculationId}',
      'GET calculations/groups',
      'POST calculations/groups',
      'PUT calculations/groups/{groupId}',
      'DELETE calculations/groups/{groupId}',
      'POST calculations/groups/assign',
      // Guest menus with publishing
      'GET guest-menus',
      'POST guest-menus',
      'GET guest-menus/{menuId}',
      'PATCH guest-menus/{menuId}',
      'DELETE guest-menus/{menuId}',
      'PUT guest-menus/{menuId}/draft',
      'POST guest-menus/{menuId}/duplicate',
      'GET guest-menus/{menuId}/preview',
      'POST guest-menus/{menuId}/preview-token/regenerate',
      'POST guest-menus/{menuId}/publish',
      'POST guest-menus/{menuId}/unpublish',
      'GET guest-menus/{menuId}/qr.svg',
      'PUT guest-menus/reorder',
      'GET guest-menus/templates',
      'POST guest-menus/templates',
      'GET guest-menus/templates/{templateId}',
      'PUT guest-menus/templates/{templateId}',
      'DELETE guest-menus/templates/{templateId}',
      'GET guest-menus/templates/built-in',
      // Monitor content (not its key)
      'GET admin/signage',
      'PUT admin/signage',
      'POST admin/signage/slides',
      'PATCH admin/signage/slides',
      'DELETE admin/signage/slides/{slideId}',
      'PATCH admin/signage/slides/{slideId}/guest-menu',
      'GET admin/signage/slides/{slideId}/image',
      'POST admin/signage/slides/guest-menu',
      // Deleting bookings
      'DELETE statistics/cocktails/{cocktailStatisticId}',
      'DELETE statistics/logs/{cocktailStatisticId}',
    ];
    const pinned = Object.fromEntries(
      (
        [
          ['read', read],
          ['order', order],
          ['bar', bar],
          ['manage', manage],
        ] as const
      ).flatMap(([tier, operations]) =>
        operations.map((operation) => {
          const [method, path] = operation.split(' ');
          return [`${method} ${W}/${path}`, tier];
        }),
      ),
    );
    expect(tiers).toEqual(pinned);
  });

  it('every tier asks for no more than its role: `read`, `order` and `bar` for USER, `manage` up to MANAGER', async () => {
    const failures = (await flattenOperations())
      .filter((op) => op.spec.device)
      .filter((op) => {
        const minimum = minimumRequiredRole(op.spec.roles);
        return op.spec.device === 'manage' ? minimum !== 'USER' && minimum !== 'MANAGER' : minimum !== 'USER';
      })
      .map((op) => `${label(op)} (${op.spec.device}, min ${minimumRequiredRole(op.spec.roles)})`);
    expect(failures).toEqual([]);
  });

  it('refuses a device of the workspace for every operation without a device tier (401), without reading its cookie', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const lastSeenAt = new Date(Date.now() - 60 * 60 * 1000);
    const device = await seedDevice(seeded.workspace.id, { baseAccess: 'BAR', lastSeenAt });
    const failures: string[] = [];
    let checked = 0;

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || op.spec.device) continue;
      checked++;
      const result = await call(op, seeded.workspace.id, deviceCookie(device.token));
      if (result.status !== 401) failures.push(`${label(op)} → ${describeResult(result)}`);
    }

    expect(checked).toBeGreaterThan(80);
    expect(failures).toEqual([]);
    // A read cookie would have recorded the use.
    expect((await prisma.workspaceDevice.findUniqueOrThrow({ where: { id: device.id } })).lastSeenAt).toEqual(lastSeenAt);
  });

  it('refuses every tier below the required one (403) and passes authorization at or above it', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const workspaceId = seeded.workspace.id;
    const devices: Array<[string, DeviceAccessLevel, string]> = [
      ['VIEW', 'read', (await seedDevice(workspaceId, { baseAccess: 'VIEW' })).token],
      ['ORDER', 'order', (await seedDevice(workspaceId, { baseAccess: 'ORDER' })).token],
      ['BAR', 'bar', (await seedDevice(workspaceId, { baseAccess: 'BAR' })).token],
      ['BAR with requireOperator', 'read', (await seedDevice(workspaceId, { baseAccess: 'BAR', requireOperator: true })).token],
      ['LOCKED', 'locked', (await seedDevice(workspaceId, { baseAccess: 'LOCKED' })).token],
    ];
    const failures: string[] = [];
    let refused = 0;

    for (const op of await workspaceOperations()) {
      const required = op.spec.device;
      if (!bindingFor(op) || !required || isStream(op)) continue;
      for (const [name, granted, token] of devices) {
        const result = await call(op, workspaceId, deviceCookie(token));
        const refusedByTier = result.status === 403 && /device access does not allow/.test(JSON.stringify(result.json));
        if (deviceTierAllows(granted, required)) {
          // Placeholder ids/bodies make handlers answer 400/404 — anything but an auth rejection is fine.
          if (result.status === 401 || result.status === 403) failures.push(`${label(op)} (${required}) as ${name} → ${describeResult(result)}`);
        } else {
          refused++;
          if (!refusedByTier) failures.push(`${label(op)} (${required}) as ${name} should be refused → ${describeResult(result)}`);
        }
      }
    }

    expect(refused).toBeGreaterThan(5);
    expect(failures).toEqual([]);
  });

  it('refuses a device of another workspace for every operation with a device tier (403)', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const other = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const foreign = await seedDevice(other.workspace.id, { baseAccess: 'BAR' });
    const failures: string[] = [];

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || !op.spec.device) continue;
      const result = await call(op, seeded.workspace.id, deviceCookie(foreign.token));
      if (result.status !== 403 || !/not paired with this workspace/.test(JSON.stringify(result.json)))
        failures.push(`${label(op)} → ${describeResult(result)}`);
    }

    expect(failures).toEqual([]);
  });

  it('refuses revoked, expired and unknown devices like anonymous callers (401)', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const workspaceId = seeded.workspace.id;
    const day = 24 * 60 * 60 * 1000;
    const callers: Array<[string, string]> = [
      ['revoked', (await seedDevice(workspaceId, { revokedAt: new Date() })).token],
      ['expired', (await seedDevice(workspaceId, { pairedAt: new Date(Date.now() - 100 * day), expiresAt: new Date(Date.now() - day) })).token],
      ['unknown', 'A'.repeat(43)],
      ['malformed', 'not-a-token'],
    ];
    const failures: string[] = [];

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || !op.spec.device) continue;
      for (const [name, token] of callers) {
        const result = await call(op, workspaceId, deviceCookie(token));
        if (result.status !== 401) failures.push(`${label(op)} as ${name} device → ${describeResult(result)}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it('refuses devices on every route for signed-in persons (withAuthentication)', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'OWNER' }] });
    const device = await seedDevice(seeded.workspace.id);
    const failures: string[] = [];
    const operations = (await flattenOperations()).filter((op) => op.spec.auth === 'user');

    for (const op of operations) {
      const binding = bindingFor(op);
      if (!binding) {
        failures.push(`${label(op)} → no handler binding`);
        continue;
      }
      const result = await invokeHandler(binding.handler, requestOptionsForOperation(op, { headers: deviceCookie(device.token) }));
      if (result.status !== 401) failures.push(`${label(op)} → ${describeResult(result)}`);
    }
    // Hand-wired routes of the signed-in person (own account, own join requests).
    for (const [name, handler] of [
      ['GET /api/users', usersHandler],
      ['GET /api/users/workspace-requests', workspaceRequestsHandler],
    ] as const) {
      const result = await invokeHandler(handler, { method: 'GET', headers: deviceCookie(device.token) });
      if (result.status !== 401) failures.push(`${name} → ${describeResult(result)}`);
    }

    expect(operations.length).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  });
});

/**
 * Operators of bar devices (docs/DEVICES.md "Operators"): a profile signed in with its PIN replaces the base access of
 * the device. Staff without an account and USER members reach `bar`, MANAGER members `manage` (capped by the device's
 * `maxRole`); every operation without a tier stays refused, settings included.
 */
describe('v1 auth matrix: operators of bar devices (integration)', () => {
  const isStream = (op: FlatOperation) => op.basePath === '/workspaces/{workspaceId}/events';

  /** One operator per kind, on a device that reads only by itself (`VIEW`), so the tiers come from the operators. */
  async function seedOperators(): Promise<{ workspaceId: string; operators: Array<[string, DeviceTier, Record<string, string>]> }> {
    const seeded = await seedWorkspace({ users: (['USER', 'MANAGER', 'ADMIN', 'OWNER'] as Role[]).map((role) => ({ role })) });
    const workspaceId = seeded.workspace.id;
    const device = await seedDevice(workspaceId, { baseAccess: 'VIEW', requireOperator: true });
    const capped = await seedDevice(workspaceId, { maxRole: 'USER' });
    const staff = await seedProfile(workspaceId, { name: 'Staff' });
    const user = await seedProfile(workspaceId, { linkedUserId: findUserByRole(seeded, 'USER').user.id, name: 'User' });
    const manager = await seedProfile(workspaceId, { linkedUserId: findUserByRole(seeded, 'MANAGER').user.id, name: 'Manager' });
    const owner = await seedProfile(workspaceId, { linkedUserId: findUserByRole(seeded, 'OWNER').user.id, name: 'Owner' });
    const on = async (target: { id: string; token: string }, profileId: string) =>
      operatorCookies(target.token, await seedOperatorSession(target.id, profileId));
    return {
      workspaceId,
      operators: [
        ['staff without an account', 'bar', await on(device, staff.id)],
        ['USER member', 'bar', await on(device, user.id)],
        ['MANAGER member', 'manage', await on(device, manager.id)],
        ['OWNER member (never above MANAGER)', 'manage', await on(device, owner.id)],
        ['MANAGER member capped to USER by maxRole', 'bar', await on(capped, manager.id)],
      ],
    };
  }

  it('operators reach the tier of their role and are refused above it (403)', async () => {
    const { workspaceId, operators } = await seedOperators();
    const failures: string[] = [];
    let refused = 0;

    for (const op of await workspaceOperations()) {
      const required = op.spec.device;
      if (!bindingFor(op) || !required || isStream(op)) continue;
      for (const [name, granted, headers] of operators) {
        const result = await call(op, workspaceId, headers);
        const refusedByTier = result.status === 403 && /device access does not allow/.test(JSON.stringify(result.json));
        if (deviceTierAllows(granted, required)) {
          // Placeholder ids/bodies make handlers answer 400/404 — anything but an auth rejection is fine.
          if (result.status === 401 || result.status === 403) failures.push(`${label(op)} (${required}) as ${name} → ${describeResult(result)}`);
        } else {
          refused++;
          if (!refusedByTier) failures.push(`${label(op)} (${required}) as ${name} should be refused → ${describeResult(result)}`);
        }
      }
    }

    expect(refused).toBeGreaterThan(150);
    expect(failures).toEqual([]);
  });

  it('refuses every operation without a device tier for every operator (401), settings included, without reading the cookies', async () => {
    const { workspaceId, operators } = await seedOperators();
    const before = await prisma.deviceOperatorSession.findMany({ orderBy: { id: 'asc' } });
    const failures: string[] = [];

    for (const op of await workspaceOperations()) {
      if (!bindingFor(op) || op.spec.device) continue;
      for (const [name, , headers] of operators) {
        const result = await call(op, workspaceId, headers);
        if (result.status !== 401) failures.push(`${label(op)} as ${name} → ${describeResult(result)}`);
      }
    }

    expect(failures).toEqual([]);
    expect(await prisma.deviceOperatorSession.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });

  it('drops an operator session that is not of this device and its bar: the request runs as the device alone', async () => {
    const seeded = await seedWorkspace({ users: [{ role: 'MANAGER' }] });
    const other = await seedWorkspace({ users: [{ role: 'MANAGER' }] });
    const device = await seedDevice(seeded.workspace.id);
    const foreignProfile = await seedProfile(other.workspace.id, { linkedUserId: findUserByRole(other, 'MANAGER').user.id });
    // Such a session cannot be signed in; a forged one is ignored.
    const forged = await seedOperatorSession(device.id, foreignProfile.id);
    const createGlass = (await workspaceOperations()).find((op) => op.method === 'POST' && op.basePath === '/workspaces/{workspaceId}/glasses')!;
    const result = await call(createGlass, seeded.workspace.id, operatorCookies(device.token, forged));
    expect(result.status).toBe(403);
    expect(result.headers['X-CM-Operator']).toBe('ended');
  });
});

describe('v1 auth matrix helpers', () => {
  it('minimumRequiredRole picks lowest acceptable role', () => {
    expect(minimumRequiredRole(['ADMIN'])).toBe('ADMIN');
    expect(minimumRequiredRole(['MANAGER', 'ADMIN'])).toBe('MANAGER');
  });

  it('roleBelowMinimum returns role under threshold', () => {
    expect(roleBelowMinimum(['MANAGER'])).toBe('USER');
    expect(roleBelowMinimum(['USER'])).toBeNull();
  });
});
