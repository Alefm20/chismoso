// Adaptado: cifrado AES-256-GCM genérico (p. ej. contactos de competidores).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Secretos guardados cifrados en la BD con AES-256-GCM.
// Formato: v1.<iv>.<authTag>.<ciphertext> (base64url).
// Clave: 32 bytes en base64 o 64 caracteres hex.
export function parseEncryptionKey(raw: string | undefined): Buffer {
  if (!raw) throw new Error('La clave de cifrado no está definida');
  const key = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw, 'base64');
  if (key.length !== 32)
    throw new Error('La clave de cifrado debe tener 32 bytes (base64 o hex)');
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
    throw new Error('token cifrado malformado');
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
