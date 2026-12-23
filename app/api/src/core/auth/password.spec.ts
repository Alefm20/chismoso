// Verificación de contraseñas scrypt (formato del seed de M02).
import { randomBytes, scryptSync } from 'node:crypto';
import { hashPassword, verifyPassword } from './password.js';

// Mismo algoritmo y formato que prisma/seed.ts.
function seedHash(password: string) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

describe('password (scrypt)', () => {
  it('REQ-096: acepta la contraseña correcta de un hash del seed y rechaza otra', async () => {
    const h = seedHash('clave-correcta');
    expect(await verifyPassword('clave-correcta', h)).toBe(true);
    expect(await verifyPassword('clave-incorrecta', h)).toBe(false);
  });

  it('hashPassword produce el formato scrypt$N$r$p$salt$hash y se verifica', async () => {
    const h = await hashPassword('otra-clave');
    expect(h).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword('otra-clave', h)).toBe(true);
  });

  it('rechaza hashes nulos, malformados o con parámetros abusivos', async () => {
    expect(await verifyPassword('x', null)).toBe(false);
    expect(await verifyPassword('x', 'bcrypt$...')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$1048576$8$1$AAAA$AAAA')).toBe(false);
  });
});
