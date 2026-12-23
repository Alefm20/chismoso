import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { scramVerifier, setRolePassword } from '../../prisma/api-role-password.js';
import { createPg } from './helpers.js';

// La contraseña no viaja en el SQL: un ALTER ROLE fallido quedaría entero en el
// registro de Postgres. Se prueba con un rol propio, nunca con chismoso_api.
describe('Contraseña del rol de la API (integración)', () => {
  const role = `chismoso_tmp_s2a_${randomBytes(4).toString('hex')}`;
  const password = `solo-prueba ${randomBytes(6).toString('hex')} '"$\\`;
  let pg: Client;

  const stored = async () =>
    (await pg.query<{ rolpassword: string }>('SELECT rolpassword FROM pg_authid WHERE rolname = $1', [role])).rows[0].rolpassword;

  beforeAll(async () => {
    pg = await createPg('owner');
    await pg.query(`CREATE ROLE ${role} NOLOGIN`);
  });

  afterAll(async () => {
    await pg?.query(`DROP ROLE IF EXISTS ${role}`);
    await pg?.end();
  });

  it('REQ-039: el verificador es el mismo que genera Postgres con esa sal', async () => {
    await pg.query("SET password_encryption = 'scram-sha-256'");
    await pg.query(`ALTER ROLE ${role} PASSWORD ${pg.escapeLiteral(password)}`);
    const byPostgres = await stored();
    const [, iterations, salt] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$/.exec(byPostgres)!;
    expect(scramVerifier(password, Buffer.from(salt, 'base64'), Number(iterations))).toBe(byPostgres);
  });

  it('REQ-039: al ponerla, Postgres guarda el verificador tal cual y el SQL no lleva la contraseña', async () => {
    const sent: string[] = [];
    const spy = { query: (sql: string) => (sent.push(sql), pg.query(sql)), escapeLiteral: (s: string) => pg.escapeLiteral(s), escapeIdentifier: (s: string) => pg.escapeIdentifier(s) };
    await setRolePassword(spy, role, password);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain(password.slice(0, 20));
    const verifier = await stored();
    expect(sent[0]).toContain(verifier);
    const [, salt] = /^SCRAM-SHA-256\$4096:([^$]+)\$/.exec(verifier)!;
    expect(scramVerifier(password, Buffer.from(salt, 'base64'))).toBe(verifier);
  });

  it('REQ-039: cada vez usa otra sal, y rechaza sin repetirla una contraseña que Postgres normalizaría', () => {
    expect(scramVerifier(password)).not.toBe(scramVerifier(password));
    expect(() => scramVerifier('contraseña-ñ')).toThrow(/^(?!.*contraseña-ñ).*ASCII/);
  });
});
