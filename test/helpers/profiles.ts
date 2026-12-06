/**
 * Operator profiles for integration tests (docs/DEVICES.md "Operators"): profiles with a known PIN, operator sessions
 * on a device with their `cm-operator` token, and the cookies of a device with its operator.
 */
import prisma from '../../prisma/prisma';
import { DEVICE_COOKIE } from '@lib/devices/cookie';
import { OPERATOR_COOKIE } from '@lib/devices/operatorCookie';
import { hashDeviceToken, newDeviceToken } from '@lib/devices/secrets';
import { hashPin } from '@lib/profiles/secrets';
import { STATION_COLORS } from '@lib/stations/palette';
import type { HandlerResult } from './invokeHandler';
import { setCookies } from './devices';

export const TEST_PIN = '4711';
/** A PIN long enough for the profile of a member with MANAGER or above (lib/profiles/pin.ts). */
export const MANAGER_TEST_PIN = '471147';

/** bcrypt takes a while; profiles of a test file share the hash of `TEST_PIN`. */
let testPinHash: Promise<string> | null = null;
let managerPinHash: Promise<string> | null = null;

export interface SeedProfileOptions {
  name?: string;
  color?: string;
  /** Defaults to `TEST_PIN`. */
  pin?: string;
  /** A member profile of this user. */
  linkedUserId?: string;
  stationIds?: string[];
  archivedAt?: Date | null;
  failedAttempts?: number;
  lockedUntil?: Date | null;
  pinLockLevel?: number;
  pinHardLockedAt?: Date | null;
  /** Defaults to the length of the PIN; `null` stands for a PIN set before its length was noted. */
  pinLength?: number | null;
}

export interface SeededProfile {
  id: string;
  workspaceId: string;
  name: string;
  color: string;
  pin: string;
}

export async function seedProfile(workspaceId: string, options: SeedProfileOptions = {}): Promise<SeededProfile> {
  const pin = options.pin ?? TEST_PIN;
  const pinHash =
    pin === TEST_PIN
      ? await (testPinHash ??= hashPin(TEST_PIN))
      : pin === MANAGER_TEST_PIN
        ? await (managerPinHash ??= hashPin(MANAGER_TEST_PIN))
        : await hashPin(pin);
  const profile = await prisma.workspaceProfile.create({
    data: {
      workspaceId,
      displayName: options.name ?? (options.linkedUserId ? 'Mitglied' : 'Anna'),
      color: options.color ?? STATION_COLORS.blue,
      pinHash,
      isMemberProfile: options.linkedUserId !== undefined,
      linkedUserId: options.linkedUserId ?? null,
      archivedAt: options.archivedAt ?? null,
      failedAttempts: options.failedAttempts ?? 0,
      lockedUntil: options.lockedUntil ?? null,
      pinLockLevel: options.pinLockLevel ?? 0,
      pinHardLockedAt: options.pinHardLockedAt ?? null,
      pinLength: options.pinLength === undefined ? pin.length : options.pinLength,
      stations: { create: (options.stationIds ?? []).map((stationId) => ({ stationId })) },
    },
  });
  return { id: profile.id, workspaceId, name: profile.displayName, color: profile.color, pin };
}

export interface SeedOperatorOptions {
  startedAt?: Date;
  lastActivityAt?: Date;
  /** Defaults to the profile's current version. */
  pinVersion?: number;
  /** An ended session (kept like this only while the bar attributes profiles). */
  endedAt?: Date;
  endReason?: string;
}

/** Signs `profileId` in on the device without a PIN check; resolves the raw `cm-operator` token. */
export async function seedOperatorSession(deviceId: string, profileId: string, options: SeedOperatorOptions = {}): Promise<string> {
  const token = newDeviceToken();
  const now = new Date();
  const profile = await prisma.workspaceProfile.findUniqueOrThrow({ where: { id: profileId }, select: { pinVersion: true } });
  await prisma.deviceOperatorSession.create({
    data: {
      deviceId,
      profileId,
      tokenHash: hashDeviceToken(token),
      pinVersion: options.pinVersion ?? profile.pinVersion,
      startedAt: options.startedAt ?? now,
      lastActivityAt: options.lastActivityAt ?? options.startedAt ?? now,
      endedAt: options.endedAt ?? null,
      endReason: options.endReason ?? null,
    },
  });
  return token;
}

/** Request headers of a paired browser with its operator. */
export function operatorCookies(deviceToken: string, operatorToken: string): Record<string, string> {
  return { cookie: `${DEVICE_COOKIE}=${deviceToken}; ${OPERATOR_COOKIE}=${operatorToken}` };
}

/** The `cm-operator` cookie an answer sets (token and attributes), or undefined. */
export function operatorCookieOf(result: Pick<HandlerResult, 'headers'>): { token: string; attributes: string[]; maxAge: number | null } | undefined {
  const cookie = setCookies(result).find((value) => value.startsWith(`${OPERATOR_COOKIE}=`));
  if (!cookie) return undefined;
  const [pair, ...attributes] = cookie.split('; ');
  const maxAge = attributes.find((attribute) => attribute.startsWith('Max-Age='));
  return { token: pair!.slice(OPERATOR_COOKIE.length + 1), attributes, maxAge: maxAge ? Number(maxAge.slice('Max-Age='.length)) : null };
}
