import { createHash } from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAIRING_CODE_ALPHABET, formatPairingCode, generatePairingCode, normalizePairingCode, pairingPath, takePairingCode } from '@lib/devices/pairingCode';
import { hashDeviceToken, hashPairingCode, isDeviceTokenShape, newDeviceToken, newPairingCode } from '@lib/devices/secrets';

describe('normalizePairingCode', () => {
  it('ignores case, hyphens and spaces', () => {
    expect(normalizePairingCode('k7q2-m9xd')).toBe('K7Q2M9XD');
    expect(normalizePairingCode(' K7Q2 M9XD ')).toBe('K7Q2M9XD');
    expect(normalizePairingCode('K7-Q2-M9-XD')).toBe('K7Q2M9XD');
  });

  it('reads O as 0 and I and L as 1', () => {
    expect(normalizePairingCode('OOII-LLoi')).toBe('00111101');
  });

  it('refuses inputs that cannot be a code', () => {
    for (const input of ['', 'K7Q2-M9X', 'K7Q2-M9XDA', 'K7Q2-M9XU', 'K7Q2_M9XD', 'K7Q2-M9X!', `${'-'.repeat(60)}K7Q2M9XD`]) {
      expect(normalizePairingCode(input)).toBeNull();
    }
    expect(normalizePairingCode(42 as unknown as string)).toBeNull();
  });
});

describe('generatePairingCode', () => {
  it('maps 40 random bits to 8 characters of the alphabet', () => {
    expect(generatePairingCode(() => new Uint8Array(5))).toBe('00000000');
    expect(generatePairingCode(() => new Uint8Array(5).fill(255))).toBe('ZZZZZZZZ');
    // 0x0842108421 = 00001 00001 … in groups of 5 bits
    expect(generatePairingCode(() => Uint8Array.from([0x08, 0x42, 0x10, 0x84, 0x21]))).toBe('11111111');
  });

  it('creates codes that survive display and input', () => {
    for (let index = 0; index < 50; index++) {
      const code = newPairingCode();
      expect(code).toMatch(new RegExp(`^[${PAIRING_CODE_ALPHABET}]{8}$`));
      expect(normalizePairingCode(formatPairingCode(code))).toBe(code);
      expect(normalizePairingCode(formatPairingCode(code).toLowerCase())).toBe(code);
    }
  });

  it('links the pairing page with the display form', () => {
    expect(formatPairingCode('K7Q2M9XD')).toBe('K7Q2-M9XD');
    expect(pairingPath('K7Q2M9XD')).toBe('/geraet#code=K7Q2-M9XD');
  });

  it('reads the code from the fragment, or from the query of older QR codes, and removes it', () => {
    expect(takePairingCode('https://bar.example/geraet#code=K7Q2-M9XD')).toEqual({ code: 'K7Q2-M9XD', rest: '/geraet' });
    expect(takePairingCode('https://bar.example/geraet?code=K7Q2-M9XD')).toEqual({ code: 'K7Q2-M9XD', rest: '/geraet' });
    expect(takePairingCode(pairingPath('K7Q2M9XD'))).toEqual({ code: 'K7Q2-M9XD', rest: '/geraet' });
    // The fragment wins; both are removed, other parameters stay.
    expect(takePairingCode('/geraet?code=AAAA-AAAA&lang=de#code=K7Q2-M9XD&x=1')).toEqual({ code: 'K7Q2-M9XD', rest: '/geraet?lang=de#x=1' });
    // An empty code is still removed.
    expect(takePairingCode('/geraet#code=')).toEqual({ code: '', rest: '/geraet' });
    expect(takePairingCode('/geraet?code=%4B7Q2-M9XD')).toEqual({ code: 'K7Q2-M9XD', rest: '/geraet' });
    expect(takePairingCode('/geraet?code=' + 'A'.repeat(100))!.code).toHaveLength(64);
  });

  it('leaves links without a code alone', () => {
    expect(takePairingCode('https://bar.example/geraet')).toBeNull();
    expect(takePairingCode('/geraet?lang=de#top')).toBeNull();
  });
});

describe('hashPairingCode', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is an HMAC keyed with the auth secret, not a plain hash of the code', () => {
    vi.stubEnv('BETTER_AUTH_SECRET', 'secret-a');
    const hash = hashPairingCode('K7Q2M9XD');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPairingCode('K7Q2M9XD')).toBe(hash);
    expect(hashPairingCode('K7Q2M9XE')).not.toBe(hash);
    expect(hash).not.toBe(createHash('sha256').update('K7Q2M9XD').digest('hex'));

    vi.stubEnv('BETTER_AUTH_SECRET', 'secret-b');
    expect(hashPairingCode('K7Q2M9XD')).not.toBe(hash);
  });

  it('refuses to work without a secret', () => {
    vi.stubEnv('BETTER_AUTH_SECRET', '');
    vi.stubEnv('NEXTAUTH_SECRET', '');
    expect(() => hashPairingCode('K7Q2M9XD')).toThrow(/BETTER_AUTH_SECRET/);
  });
});

describe('device tokens', () => {
  it('are 256-bit base64url secrets stored as SHA-256', () => {
    const token = newDeviceToken();
    expect(isDeviceTokenShape(token)).toBe(true);
    expect(newDeviceToken()).not.toBe(token);
    expect(hashDeviceToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
  });

  it('refuses other shapes before any lookup', () => {
    for (const value of ['', 'short', `${newDeviceToken()}x`, `${newDeviceToken().slice(0, 42)}=`, `${newDeviceToken().slice(0, 42)}+`]) {
      expect(isDeviceTokenShape(value)).toBe(false);
    }
  });
});
