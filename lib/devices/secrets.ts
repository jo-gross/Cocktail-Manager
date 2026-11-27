/**
 * Secrets of bar devices (server only). Neither pairing codes nor device tokens are stored in plain text:
 * - pairing codes as HMAC-SHA256 keyed with `BETTER_AUTH_SECRET` and a domain separator, so a database dump alone
 *   does not reveal a valid code (40 bits could otherwise be brute-forced offline);
 * - device tokens (256 bit, in the `cm-device` cookie) as SHA-256, which is enough for a random secret of that size.
 * Members appear to devices under an opaque key per bar (`opaqueMemberKey`), never with their user id.
 */
import { createHash, createHmac, randomBytes } from 'crypto';
import { generatePairingCode } from './pairingCode';

const PAIRING_CODE_PURPOSE = 'device-pairing-code:v1';
const MEMBER_KEY_PURPOSE = 'device-member-key:v1';

function getSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('BETTER_AUTH_SECRET is required for bar devices');
  return secret;
}

/**
 * A member as a bar device sees them (queue origins): stable per bar, so the device can group by origin, but neither
 * the user id nor linkable across bars without the server secret. 22 base64url characters (132 bits).
 */
export function opaqueMemberKey(workspaceId: string, userId: string): string {
  return `m_${createHmac('sha256', getSecret()).update(`${MEMBER_KEY_PURPOSE}:${workspaceId}:${userId}`).digest('base64url').slice(0, 22)}`;
}

/** HMAC of a normalised pairing code (see `normalizePairingCode`), hex. */
export function hashPairingCode(normalizedCode: string): string {
  return createHmac('sha256', getSecret()).update(`${PAIRING_CODE_PURPOSE}:${normalizedCode}`).digest('hex');
}

export function newPairingCode(): string {
  return generatePairingCode((length) => randomBytes(length));
}

/** A new device token: 32 random bytes, base64url (43 characters). */
export function newDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Cheap shape check before hashing: base64url of 32 bytes. */
export function isDeviceTokenShape(value: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(value);
}
