/**
 * Device access (server only, docs/DEVICES.md): the `cm-device` cookie is hashed and looked up on **every** request.
 * There is no cache, so a revoked or expired device is refused by the next request. The lookup writes at most every
 * 5 minutes (`lastSeenAt`) and extends the expiry at most once a day (lib/devices/lifetime.ts).
 */
import type { NextApiRequest } from 'next';
import type { Prisma } from '@generated/prisma/client';
import prisma from '../../prisma/prisma';
import { asWorkspace } from '../../prisma/asWorkspace';
import { isSecureRequest } from '@lib/http/cookies';
import { DEVICE_USER_ID_PREFIX, type DeviceOperator, type DevicePrincipal } from '@lib/http/requestAuth';
import { effectiveDeviceTier } from './access';
import { readDeviceToken, serializeDeviceCookie } from './cookie';
import { deviceTouch, secondsUntil } from './lifetime';
import { hashDeviceToken, isDeviceTokenShape } from './secrets';
import type { User } from '@generated/prisma/client';

export const MAX_DEVICE_USER_AGENT_LENGTH = 300;

/** Relations every device read needs: its stations in their order and the workspace row for the handlers. */
export const activeDeviceInclude = {
  stations: { select: { stationId: true }, orderBy: [{ sortOrder: 'asc' }, { stationId: 'asc' }] },
  workspace: true,
} satisfies Prisma.WorkspaceDeviceInclude;

export type ActiveDevice = Prisma.WorkspaceDeviceGetPayload<{ include: typeof activeDeviceInclude }>;

export interface AuthenticatedDevice {
  device: ActiveDevice;
  principal: DevicePrincipal;
  /** `Set-Cookie` value when this request extended the expiry (the cookie follows `expiresAt`). */
  renewedCookie: string | null;
}

export function isDeviceActive(device: { revokedAt: Date | null; expiresAt: Date }, now = new Date()): boolean {
  return device.revokedAt === null && device.expiresAt.getTime() > now.getTime();
}

/** The device of a request, with its operator if one is signed in (lib/devices/operatorSession.ts). */
export function devicePrincipal(device: ActiveDevice, operator?: DeviceOperator | null): DevicePrincipal {
  return {
    kind: 'device',
    deviceId: device.id,
    workspaceId: device.workspaceId,
    access: effectiveDeviceTier(device, operator),
    baseAccess: device.baseAccess,
    name: device.name,
    stationIds: device.stations.map((entry) => entry.stationId),
    ...(operator ? { operator } : {}),
  };
}

/** The synthetic user a device acts as in handlers: no User row, `actorUserId` maps it to `null`. */
export function deviceActorUser(device: Pick<ActiveDevice, 'id' | 'name'>): User {
  return {
    id: `${DEVICE_USER_ID_PREFIX}${device.id}`,
    name: device.name,
    email: null,
    emailVerified: false,
    image: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

export function truncateUserAgent(value: string | string[] | undefined): string | null {
  const agent = Array.isArray(value) ? value[0] : value;
  return agent ? agent.slice(0, MAX_DEVICE_USER_AGENT_LENGTH) : null;
}

/** The active device of a raw token (not revoked, not expired), without touching it. */
export async function findActiveDevice(token: string | undefined, now = new Date()): Promise<ActiveDevice | null> {
  if (!token || !isDeviceTokenShape(token)) return null;
  const device = await prisma.workspaceDevice.findUnique({ where: { tokenHash: hashDeviceToken(token) }, include: activeDeviceInclude });
  if (!device || !isDeviceActive(device, now)) return null;
  return { ...device, workspace: asWorkspace(device.workspace) };
}

/**
 * The device of the request's `cm-device` cookie, or `null` (no cookie, unknown, revoked or expired). Records the
 * use (throttled); a failed write is logged and does not refuse the request.
 */
export async function authenticateDevice(req: NextApiRequest, now = new Date()): Promise<AuthenticatedDevice | null> {
  const token = readDeviceToken(req);
  const device = await findActiveDevice(token, now);
  if (!device || !token) return null;

  let renewedCookie: string | null = null;
  const touch = deviceTouch(device, now);
  if (touch) {
    try {
      const { count } = await prisma.workspaceDevice.updateMany({
        where: { id: device.id, tokenHash: device.tokenHash, revokedAt: null, expiresAt: { gt: now } },
        data: { ...touch, ...(touch.lastSeenAt ? { userAgent: truncateUserAgent(req.headers['user-agent']) } : {}) },
      });
      if (count === 0) return null;
      if (touch.lastSeenAt) device.lastSeenAt = touch.lastSeenAt;
      if (touch.expiresAt) {
        device.expiresAt = touch.expiresAt;
        renewedCookie = serializeDeviceCookie(token, secondsUntil(touch.expiresAt, now), isSecureRequest(req));
      }
    } catch (error) {
      console.error('Could not record the use of a device:', (error as Error).message);
    }
  }
  return { device, principal: devicePrincipal(device), renewedCookie };
}
