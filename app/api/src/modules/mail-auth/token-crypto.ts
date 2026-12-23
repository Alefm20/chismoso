import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// DEC-012/DEC-048: los tokens OAuth de Gmail se guardan cifrados en la BD con
// AES-256-GCM. Formato: v1.<iv>.<authTag>.<ciphertext> (base64url).
// MAIL_TOKEN_ENC_KEY: 32 bytes en base64 o 64 caracteres hex.
export function parseEncryptionKey(raw: string | undefined): Buffer {
  if (!raw) throw new Error('MAIL_TOKEN_ENC_KEY is not set');
  const key = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw, 'base64');
  if (key.length !== 32)
    throw new Error('MAIL_TOKEN_ENC_KEY must be 32 bytes (base64 or hex)');
  return key;
}

export function encryptToken(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return ['v1', iv, tag, ciphertext]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function decryptToken(payload: string, key: Buffer): string {
  const [version, iv, tag, ciphertext] = payload.split('.');
  if (version !== 'v1' || !iv || !tag || ciphertext === undefined) {
    throw new Error('malformed encrypted token');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
