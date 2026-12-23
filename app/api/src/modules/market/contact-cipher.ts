// Cifrado de los contactos de competencias y vendedores: AES-256-GCM
// (token-crypto) con CONTACTS_ENC_KEY. El teléfono se guarda además como
// HMAC-SHA256 (CONTACTS_HMAC_KEY) de su forma E.164, para reconocer el mismo
// número sin descifrar. Las claves viven solo en la API y nunca se registran.
// - Sin ninguna de las dos: la API arranca y avisa; lo que cifra o descifra
//   responde 503 CONTACTS_NOT_CONFIGURED. Nada se guarda en claro.
// - Una sola, repetidas o mal escritas: no arranca.
// Si se cambia CONTACTS_ENC_KEY, lo guardado antes ya no se puede leer.
import { createHmac } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decryptToken, encryptToken, parseEncryptionKey } from '../../core/crypto/token-crypto.js';
import { AppError } from '../../core/errors/app-error.js';
import { maskPhones } from './phone-mask.js';

/**
 * Teléfono cubano a E.164 (+53 y 8 dígitos). Quita todo lo que no sea dígito
 * y acepta 8 dígitos, 53 + 8 o 0053 + 8. Cualquier otro número -> null (no es
 * un teléfono cubano válido).
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 8) return `+53${digits}`;
  if (digits.length === 10 && digits.startsWith('53')) return `+${digits}`;
  return null;
}

/** Prefijo del phone_hash de un número que no es cubano válido (se guarda marcado). */
export const INVALID_PHONE_HASH_PREFIX = 'x:';

export const contactsNotConfigured = () =>
  new AppError(503, 'CONTACTS_NOT_CONFIGURED', 'Los contactos cifrados no están configurados en el servidor (faltan CONTACTS_ENC_KEY y CONTACTS_HMAC_KEY)');

export type ContactKeys = { enc: Buffer; hmac: Buffer };

export function parseContactKeys(enc: string | undefined, hmac: string | undefined): ContactKeys {
  const e = parseEncryptionKey(enc?.trim() || undefined);
  const h = parseEncryptionKey(hmac?.trim() || undefined);
  if (e.equals(h)) throw new Error('CONTACTS_ENC_KEY y CONTACTS_HMAC_KEY deben ser distintas');
  return { enc: e, hmac: h };
}

const isPublicId = (id: string) => /^tel:[0-9a-f]{64}$/.test(id) || maskPhones(id) === id;

export class ContactCipherCore {
  constructor(private readonly keys: ContactKeys) {}

  encrypt(plain: string | null | undefined): Uint8Array<ArrayBuffer> | null {
    if (plain === null || plain === undefined || plain === '') return null;
    return new Uint8Array(Buffer.from(encryptToken(plain, this.keys.enc), 'utf8'));
  }

  decrypt(stored: Uint8Array | null | undefined): string | null {
    if (!stored || stored.length === 0) return null;
    return decryptToken(Buffer.from(stored).toString('utf8'), this.keys.enc);
  }

  /**
   * HMAC del teléfono en E.164 si es cubano válido. Si no lo es pero tiene al
   * menos 6 dígitos, HMAC de sus dígitos con el prefijo «x:» (marcado: sirve
   * para deduplicar y buscar el mismo número, nunca coincide con uno válido).
   * Sin dígitos suficientes -> null.
   */
  phoneHash(raw: string | null | undefined): string | null {
    const e164 = normalizePhone(raw);
    if (e164) return createHmac('sha256', this.keys.hmac).update(e164).digest('hex');
    const digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length < 6) return null;
    return INVALID_PHONE_HASH_PREFIX + createHmac('sha256', this.keys.hmac).update(`raw:${digits}`).digest('hex');
  }

  /** HMAC de un identificador que lleva un teléfono. Si es solo el teléfono, vale el mismo escrito de otra forma. */
  publicId(id: string): string {
    if (isPublicId(id)) return id;
    const e164 = /^[+\d\s().-]+$/.test(id) ? normalizePhone(id) : null;
    return `tel:${createHmac('sha256', this.keys.hmac).update(`id:${e164 ?? id}`).digest('hex')}`;
  }

  /** HMAC estable de un texto que no se puede guardar en claro, como el nombre de un vendedor. */
  stableKey(text: string): string {
    return createHmac('sha256', this.keys.hmac).update(`clave:${text}`).digest('hex');
  }
}

@Injectable()
export class ContactCipher {
  private readonly core: ContactCipherCore | null;

  constructor(config: ConfigService) {
    const enc = config.get<string>('CONTACTS_ENC_KEY')?.trim();
    const hmac = config.get<string>('CONTACTS_HMAC_KEY')?.trim();
    if (!enc && !hmac) {
      this.core = null;
      new Logger(ContactCipher.name).warn('Faltan CONTACTS_ENC_KEY y CONTACTS_HMAC_KEY: no se pueden guardar ni leer contactos');
      return;
    }
    try {
      this.core = new ContactCipherCore(parseContactKeys(enc, hmac));
    } catch (err) {
      // Los mensajes de parseContactKeys no llevan el valor de las claves.
      throw new Error(`Contactos: ${(err as Error).message}. CONTACTS_ENC_KEY y CONTACTS_HMAC_KEY van las dos, distintas, cada una de: openssl rand -base64 32`);
    }
  }

  get configured(): boolean {
    return this.core !== null;
  }

  private get c(): ContactCipherCore {
    if (!this.core) throw contactsNotConfigured();
    return this.core;
  }

  /** 503 CONTACTS_NOT_CONFIGURED si faltan las claves. */
  assertConfigured(): void {
    if (!this.core) throw contactsNotConfigured();
  }

  encrypt(plain: string | null | undefined) {
    return this.c.encrypt(plain);
  }

  decrypt(stored: Uint8Array | null | undefined) {
    const core = this.c;
    try {
      return core.decrypt(stored);
    } catch {
      throw new AppError(503, 'CONTACTS_UNREADABLE', 'Este contacto no se puede leer: se guardó con otra clave o está dañado');
    }
  }

  phoneHash(raw: string | null | undefined) {
    return this.c.phoneHash(raw);
  }

  /**
   * externalId que se puede guardar en claro: el mismo, o un HMAC estable si lleva un
   * teléfono. Hay que aplicarlo también antes de buscar una oferta por su identificador.
   */
  publicId(id: string): string {
    // Sin teléfono no hace falta la clave.
    return isPublicId(id) ? id : this.c.publicId(id);
  }
  /** Para reconocer lo mismo otra vez (un vendedor, una oferta) sin guardar de quién es. */
  stableKey(text: string): string {
    return this.c.stableKey(text);
  }
}
