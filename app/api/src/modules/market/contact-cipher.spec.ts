import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContactCipher, ContactCipherCore, normalizePhone, parseContactKeys } from './contact-cipher.js';

const ENC = Buffer.alloc(32, 7).toString('base64');
const HMAC = Buffer.alloc(32, 9).toString('base64');
const config = (vars: Record<string, string | undefined>) => ({ get: (k: string) => vars[k] }) as unknown as ConfigService;

describe('normalización de teléfonos (E.164 de Cuba)', () => {
  it.each([
    ['5350000246', '+5350000246'],
    ['+53 5000 0246', '+5350000246'],
    ['50000246', '+5350000246'],
    ['0053 5000-0246', '+5350000246'],
    ['(53) 5000 0246', '+5350000246'],
  ])('%s -> %s', (raw, e164) => {
    expect(normalizePhone(raw)).toBe(e164);
  });

  it('solo +53 y 8 dígitos es válido: vacío, corto, 9 o 10 dígitos sin 53 o internacional -> null', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('12-34')).toBeNull();
    expect(normalizePhone('612345678')).toBeNull();
    expect(normalizePhone('8123456789')).toBeNull();
    expect(normalizePhone('+1 305 555 0100')).toBeNull();
  });
});

describe('ContactCipher', () => {
  const core = new ContactCipherCore(parseContactKeys(ENC, HMAC));

  it('cifra y descifra; el texto cifrado no contiene el teléfono en claro y cambia en cada cifrado', () => {
    const a = core.encrypt('5350000246')!;
    const b = core.encrypt('5350000246')!;
    expect(Buffer.from(a).toString('utf8')).not.toContain('5350000246');
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(core.decrypt(a)).toBe('5350000246');
    expect(core.encrypt(null)).toBeNull();
    expect(core.decrypt(null)).toBeNull();
  });

  it('el HMAC del teléfono es el mismo con «5350000246» y «+53 5000 0246», y depende de la clave', () => {
    const h = core.phoneHash('5350000246');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(core.phoneHash('+53 5000 0246')).toBe(h);
    expect(core.phoneHash('5350000247')).not.toBe(h);
    const other = new ContactCipherCore(parseContactKeys(ENC, Buffer.alloc(32, 3).toString('base64')));
    expect(other.phoneHash('5350000246')).not.toBe(h);
    expect(core.phoneHash('abc')).toBeNull();
    // No cubano: HMAC marcado con «x:» (deduplica el mismo número, no coincide con uno válido).
    const bad = core.phoneHash('8123456789')!;
    expect(bad).toMatch(/^x:[0-9a-f]{64}$/);
    expect(core.phoneHash('812-345-6789')).toBe(bad);
  });

  it('un identificador que es un teléfono se cambia por otro estable que no lo revela', () => {
    const id = core.publicId('5350000246');
    expect(id).toMatch(/^tel:[0-9a-f]{64}$/);
    expect(core.publicId('+53 5000 0246')).toBe(id);
    expect(core.publicId('50000247')).not.toBe(id);
    // Con el teléfono dentro de algo más, dos distintos no se confunden.
    const [a, b] = [core.publicId('anuncio 50000246 a'), core.publicId('anuncio 50000246 b')];
    expect(a).toMatch(/^tel:/);
    expect(a).not.toBe(b);
    for (const same of ['TN-1060', 'https://tienda.example/panel-53000246.html', 'manual:1b4e28ba-2fa1-11d2-883f-0016d3cca427', id]) expect(core.publicId(same)).toBe(same);
  });

  it('con otra clave de cifrado no se puede descifrar', () => {
    const other = new ContactCipherCore(parseContactKeys(Buffer.alloc(32, 1).toString('base64'), HMAC));
    expect(() => other.decrypt(core.encrypt('x'))).toThrow();
  });

  it('rechaza claves iguales o de longitud incorrecta', () => {
    expect(() => parseContactKeys(ENC, ENC)).toThrow(/distintas/);
    expect(() => parseContactKeys('corta', HMAC)).toThrow(/32 bytes/);
  });

  it('descifrar con la clave equivocada o un dato dañado da un error propio, sin el contenido', () => {
    const boot = (byte: number) => new ContactCipher(config({ CONTACTS_ENC_KEY: Buffer.alloc(32, byte).toString('base64'), CONTACTS_HMAC_KEY: HMAC }));
    const stored = boot(7).encrypt('5350000246');
    expect(() => boot(1).decrypt(stored)).toThrow(expect.objectContaining({ code: 'CONTACTS_UNREADABLE' }));
    expect(() => boot(7).decrypt(new Uint8Array(Buffer.from('5350000246')))).toThrow(expect.objectContaining({ code: 'CONTACTS_UNREADABLE' }));
  });

  it('sin ninguna clave arranca, avisa y responde 503 al usarse', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const off = new ContactCipher(config({ CONTACTS_ENC_KEY: '', CONTACTS_HMAC_KEY: ' ' }));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    for (const use of [() => off.encrypt('x'), () => off.phoneHash('50000246'), () => off.assertConfigured()]) {
      expect(use).toThrow(expect.objectContaining({ code: 'CONTACTS_NOT_CONFIGURED' }));
    }
  });

  it('con una clave mal puesta, repetida o con solo una de las dos no arranca, y el error no enseña valores', () => {
    const wrong = [
      { CONTACTS_ENC_KEY: 'corta', CONTACTS_HMAC_KEY: HMAC },
      { CONTACTS_ENC_KEY: ENC },
      { CONTACTS_HMAC_KEY: HMAC },
      { CONTACTS_ENC_KEY: ENC, CONTACTS_HMAC_KEY: ENC },
    ];
    for (const vars of wrong) {
      let message = '';
      try {
        new ContactCipher(config(vars));
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/openssl rand -base64 32/);
      for (const secret of [ENC, HMAC, 'corta']) expect(message).not.toContain(secret);
    }
  });
});

describe('stableKey', () => {
  const core = (hmac: string) => new ContactCipherCore(parseContactKeys(ENC, hmac));
  it('la misma para el mismo texto, sin contenerlo, y distinta con otra clave', () => {
    const key = core(HMAC).stableKey('persona inventada');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(core(HMAC).stableKey('persona inventada')).toBe(key);
    expect(core(HMAC).stableKey('persona inventad')).not.toBe(key);
    expect(core(Buffer.alloc(32, 8).toString('base64')).stableKey('persona inventada')).not.toBe(key);
  });
});
