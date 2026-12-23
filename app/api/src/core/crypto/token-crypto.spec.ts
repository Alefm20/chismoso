// origen: findwork-api/src/mail-auth/token-crypto.spec.ts
// Adaptado: mensajes de error en español.
import { randomBytes } from 'node:crypto';
import {
  decryptToken,
  encryptToken,
  parseEncryptionKey,
} from './token-crypto.js';

describe('token-crypto (AES-256-GCM)', () => {
  const key = randomBytes(32);

  it('round-trips a token and never stores it in clear', () => {
    const enc = encryptToken('1//refresh-token-ñ', key);
    expect(enc).not.toContain('refresh-token');
    expect(enc.startsWith('v1.')).toBe(true);
    expect(decryptToken(enc, key)).toBe('1//refresh-token-ñ');
  });

  it('uses a fresh IV each time', () => {
    expect(encryptToken('same', key)).not.toBe(encryptToken('same', key));
  });

  it('rejects a tampered ciphertext', () => {
    const parts = encryptToken('secret', key).split('.');
    const ct = Buffer.from(parts[3], 'base64url');
    ct[0] ^= 1;
    parts[3] = ct.toString('base64url');
    expect(() => decryptToken(parts.join('.'), key)).toThrow();
  });

  it('rejects a different key', () => {
    expect(() =>
      decryptToken(encryptToken('secret', key), randomBytes(32)),
    ).toThrow();
  });

  it('parses hex and base64 keys and rejects wrong lengths', () => {
    expect(parseEncryptionKey(key.toString('hex'))).toEqual(key);
    expect(parseEncryptionKey(key.toString('base64'))).toEqual(key);
    expect(() => parseEncryptionKey('short')).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey(undefined)).toThrow(/no está definida/);
  });
});
