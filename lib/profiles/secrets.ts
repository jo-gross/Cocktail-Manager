/**
 * PIN hashes of profiles (server only): bcrypt with cost 10, like the guest menu PIN (lib/guest-menu/access.ts). The
 * PIN itself is never stored, logged or returned.
 */
import { randomBytes } from 'crypto';
import bcrypt from 'bcrypt';

const BCRYPT_COST = 10;

export function hashPin(pin: string): Promise<string> {
  return bcrypt.hash(pin, BCRYPT_COST);
}

let dummyHash: Promise<string> | null = null;

/**
 * Whether `pin` matches `hash`. Without a hash (unknown or unusable profile) it compares against a random hash, so the
 * answer takes as long as for a real profile.
 */
export async function verifyPin(pin: string, hash: string | null): Promise<boolean> {
  if (hash) return bcrypt.compare(pin, hash);
  dummyHash ??= bcrypt.hash(randomBytes(16).toString('hex'), BCRYPT_COST);
  await bcrypt.compare(pin, await dummyHash);
  return false;
}
