/**
 * Request-scoped info about how a request was authenticated (set by
 * `withWorkspacePermission`). API-key requests act as the key's creator
 * (`user`), so handlers that must not grant the creator's role to the key
 * check the key's own permissions here. Bar devices act as a synthetic user
 * (see `DEVICE_USER_ID_PREFIX`) and carry their principal here.
 */
import type { IncomingMessage } from 'http';
import type { Permission } from '@generated/prisma/client';
import type { DeviceTier } from '@lib/devices/access';

/** `all` = instance master key. */
export type RequestApiKeyPermissions = readonly Permission[] | 'all';

const apiKeyAuth = new WeakMap<IncomingMessage, RequestApiKeyPermissions>();

export function setRequestApiKeyPermissions(req: IncomingMessage, permissions: RequestApiKeyPermissions): void {
  apiKeyAuth.set(req, permissions);
}

/** Permissions of the API key that authenticated `req`, or `null` for session requests. */
export function getRequestApiKeyPermissions(req: IncomingMessage): RequestApiKeyPermissions | null {
  return apiKeyAuth.get(req) ?? null;
}

/** Synthetic user id the instance master key acts as (no User row exists). */
export const MASTER_API_KEY_USER_ID = 'master-api-key';

/** Synthetic user ids of bar devices start with this (no User row exists); cuids never contain a colon. */
export const DEVICE_USER_ID_PREFIX = 'device:';

/**
 * A bar device that authenticated the request (docs/DEVICES.md). Stage D4 adds the operator (profile with PIN), which
 * can raise `access`.
 */
export interface DevicePrincipal {
  kind: 'device';
  deviceId: string;
  workspaceId: string;
  /** Effective tier (lib/devices/access.ts). */
  access: DeviceTier;
  name: string;
  /** Stations of the device in its order. */
  stationIds: string[];
}

const devicePrincipals = new WeakMap<IncomingMessage, DevicePrincipal>();

export function setRequestDevice(req: IncomingMessage, principal: DevicePrincipal): void {
  devicePrincipals.set(req, principal);
}

/** The device that authenticated `req`, or `null` for persons, API keys and the master key. */
export function getRequestDevice(req: IncomingMessage): DevicePrincipal | null {
  return devicePrincipals.get(req) ?? null;
}

/**
 * User id to store in nullable user FKs (audit logs, statistics). The master key
 * and bar devices have no user row, so they are recorded as `null` instead of
 * failing the FK.
 */
export function actorUserId(userId: string | null | undefined): string | null {
  return !userId || userId === MASTER_API_KEY_USER_ID || userId.startsWith(DEVICE_USER_ID_PREFIX) ? null : userId;
}

/**
 * Who acts in a request, for attribution (queue origin, bookings, audit): a person (session user or the creator of an
 * API key) as `userId`, a bar device as `deviceId`, nobody for the master key.
 */
export interface Actor {
  userId: string | null;
  deviceId: string | null;
}

export function requestActor(req: IncomingMessage, user: { id: string }): Actor {
  const device = getRequestDevice(req);
  if (device) return { userId: null, deviceId: device.deviceId };
  return { userId: actorUserId(user.id), deviceId: null };
}
