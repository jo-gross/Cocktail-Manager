/**
 * Bar devices for integration tests (docs/DEVICES.md): paired devices with their `cm-device` token, pairing codes,
 * and the cookies of handler answers.
 */
import prisma from '../../prisma/prisma';
import type { DeviceAccess, Prisma, Role } from '@generated/prisma/client';
import { DEVICE_COOKIE } from '@lib/devices/cookie';
import { slidingDeviceExpiry } from '@lib/devices/lifetime';
import { hashDeviceToken, hashPairingCode, newDeviceToken, newPairingCode } from '@lib/devices/secrets';
import { resolveDeviceTemplate, type DeviceTemplateInput } from '@lib/schemas/devices';
import type { HandlerResult } from './invokeHandler';

export interface SeedDeviceOptions {
  name?: string;
  baseAccess?: DeviceAccess;
  requireOperator?: boolean;
  maxRole?: Role;
  autoLockSeconds?: number | null;
  stationIds?: string[];
  pairedAt?: Date;
  /** Defaults to the expiry right after a use now (90 days, capped at 365 days after pairing). */
  expiresAt?: Date;
  /** Defaults to now, so requests within 5 minutes write nothing (stable database fingerprints). */
  lastSeenAt?: Date | null;
  revokedAt?: Date | null;
  pairedByUserId?: string | null;
}

export interface SeededDevice {
  id: string;
  workspaceId: string;
  name: string;
  /** Raw token of the `cm-device` cookie. */
  token: string;
}

export async function seedDevice(workspaceId: string, options: SeedDeviceOptions = {}): Promise<SeededDevice> {
  const now = new Date();
  const token = newDeviceToken();
  const pairedAt = options.pairedAt ?? now;
  const device = await prisma.workspaceDevice.create({
    data: {
      workspaceId,
      name: options.name ?? 'Tresen',
      tokenHash: hashDeviceToken(token),
      baseAccess: options.baseAccess ?? 'BAR',
      requireOperator: options.requireOperator ?? false,
      maxRole: options.maxRole ?? 'MANAGER',
      autoLockSeconds: options.autoLockSeconds ?? null,
      pairedAt,
      expiresAt: options.expiresAt ?? slidingDeviceExpiry(pairedAt, now),
      lastSeenAt: options.lastSeenAt === undefined ? now : options.lastSeenAt,
      revokedAt: options.revokedAt ?? null,
      pairedByUserId: options.pairedByUserId ?? null,
      stations: { create: (options.stationIds ?? []).map((stationId, sortOrder) => ({ stationId, sortOrder })) },
    },
  });
  return { id: device.id, workspaceId, name: device.name, token };
}

/** Request headers of a paired browser. */
export function deviceCookie(token: string): Record<string, string> {
  return { cookie: `${DEVICE_COOKIE}=${token}` };
}

export interface SeedPairingCodeOptions {
  device?: DeviceTemplateInput;
  maxUses?: number;
  uses?: number;
  expiresAt?: Date;
  revokedAt?: Date | null;
  createdById?: string | null;
}

/** An open pairing code (stored as HMAC like the real ones); `code` is the normalised plain code. */
export async function seedPairingCode(workspaceId: string, options: SeedPairingCodeOptions = {}): Promise<{ id: string; code: string }> {
  const code = newPairingCode();
  const row = await prisma.devicePairingCode.create({
    data: {
      workspaceId,
      codeHash: hashPairingCode(code),
      template: resolveDeviceTemplate(options.device ?? { name: 'Tablet' }) as unknown as Prisma.InputJsonValue,
      maxUses: options.maxUses ?? 1,
      uses: options.uses ?? 0,
      expiresAt: options.expiresAt ?? new Date(Date.now() + 15 * 60 * 1000),
      revokedAt: options.revokedAt ?? null,
      createdById: options.createdById ?? null,
    },
  });
  return { id: row.id, code };
}

/** `Set-Cookie` values of a handler answer. */
export function setCookies(result: Pick<HandlerResult, 'headers'>): string[] {
  const value = result.headers['Set-Cookie'];
  return value === undefined ? [] : Array.isArray(value) ? value.map(String) : [String(value)];
}

/** The `cm-device` cookie an answer sets (token and attributes), or undefined. */
export function deviceCookieOf(result: Pick<HandlerResult, 'headers'>): { token: string; attributes: string[]; maxAge: number | null } | undefined {
  const cookie = setCookies(result).find((value) => value.startsWith(`${DEVICE_COOKIE}=`));
  if (!cookie) return undefined;
  const [pair, ...attributes] = cookie.split('; ');
  const maxAge = attributes.find((attribute) => attribute.startsWith('Max-Age='));
  return { token: pair!.slice(DEVICE_COOKIE.length + 1), attributes, maxAge: maxAge ? Number(maxAge.slice('Max-Age='.length)) : null };
}
