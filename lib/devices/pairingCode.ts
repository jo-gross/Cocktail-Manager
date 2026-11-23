/**
 * Pairing codes of bar devices (pure, browser-safe): 8 characters of Crockford base32 (40 bits), shown as
 * `XXXX-XXXX`. Input is forgiving: case does not matter, `O` reads as `0`, `I` and `L` as `1`, hyphens and spaces
 * are ignored. The server stores only an HMAC of the normalised code (lib/devices/secrets.ts).
 */

/** Crockford base32: digits and letters without I, L, O and U. */
export const PAIRING_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PAIRING_CODE_LENGTH = 8;

const LOOKALIKES: Record<string, string> = { O: '0', I: '1', L: '1' };

/** The canonical 8-character code, or `null` when the input cannot be a code (wrong length or characters). */
export function normalizePairingCode(input: string): string | null {
  if (typeof input !== 'string' || input.length > 64) return null;
  const compact = input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/[OIL]/g, (char) => LOOKALIKES[char]!);
  if (compact.length !== PAIRING_CODE_LENGTH) return null;
  for (const char of compact) if (!PAIRING_CODE_ALPHABET.includes(char)) return null;
  return compact;
}

/** `XXXXXXXX` → `XXXX-XXXX` (display form). */
export function formatPairingCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** A new random code (40 bits from 5 random bytes, 5 bits per character: no modulo bias). */
export function generatePairingCode(randomBytes: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): string {
  const bytes = randomBytes(5);
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  let code = '';
  for (let index = PAIRING_CODE_LENGTH - 1; index >= 0; index--) {
    code += PAIRING_CODE_ALPHABET[Number((bits >> BigInt(index * 5)) & 31n)];
  }
  return code;
}

/** Path of the pairing page for a code (QR codes link here). */
export function pairingPath(code: string): string {
  return `/geraet?code=${encodeURIComponent(formatPairingCode(code))}`;
}
