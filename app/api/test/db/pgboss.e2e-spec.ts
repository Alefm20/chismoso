import { execFileSync } from 'node:child_process';
import { Client } from 'pg';
import { PgBoss } from 'pg-boss';
import { createPg, migrateTestDb, testDbMigrateUrl, testDbUrl } from './helpers.js';

// El worker como chismoso_api: no puede crear esquemas, así que las tablas de
// pg-boss tienen que estar instaladas y ser suyas antes de arrancarlo.
describe('pg-boss con el rol de runtime (integración)', () => {
  let pg: Client;

  // Sin DB_API_PASSWORD: el rol es de todo el servidor y su contraseña no se toca aquí.
  const ensureRole = () => {
    const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: testDbMigrateUrl() };
    delete env.DATABASE_URL_MIGRATE;
    delete env.DB_API_PASSWORD;
    return execFileSync('node', ['prisma/ensure-api-role.mjs'], { env, encoding: 'utf8' });
  };

  /** Arranca pg-boss, encola un trabajo y lo recoge. */
  async function roundTrip(url: string, queue: string) {
    const boss = new PgBoss(url);
    const errors: Error[] = [];
    boss.on('error', (err) => errors.push(err));
    await boss.start();
    try {
      await boss.createQueue(queue);
      const id = await boss.send(queue, { hola: 1 });
      const jobs = await boss.fetch(queue);
      expect(jobs.map((j) => j.id)).toEqual([id]);
    } finally {
      await boss.stop({ graceful: false });
    }
    expect(errors).toEqual([]);
  }

  const foreignOwned = async () =>
    (await pg.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'pgboss' AND c.relkind IN ('r', 'p', 'v', 'S') AND pg_get_userbyid(c.relowner) <> 'chismoso_api'`,
    )).rows;

  beforeAll(async () => {
    migrateTestDb();
    pg = await createPg('owner');
  });

  beforeEach(async () => {
    // Como la dejan las migraciones: esquema de chismoso_api, sin tablas.
    await pg.query('DROP SCHEMA IF EXISTS pgboss CASCADE');
    await pg.query('CREATE SCHEMA pgboss AUTHORIZATION chismoso_api');
  });

  afterAll(async () => {
    await pg?.end();
  });

  it('solo con las migraciones el worker no arranca; tras ensure-api-role, sí', async () => {
    await expect(roundTrip(testDbUrl(), 'antes')).rejects.toThrow(/permission denied for database/);
    ensureRole();
    await roundTrip(testDbUrl(), 'despues');
    ensureRole(); // repetible, sin perder lo encolado
    const { rows } = await pg.query<{ n: number }>("SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'despues'");
    expect(rows[0].n).toBe(1);
  });

  it('si pg-boss ya lo había instalado el dueño, sus tablas pasan a chismoso_api', async () => {
    await roundTrip(testDbMigrateUrl(), 'dueno');
    expect((await foreignOwned()).length).toBeGreaterThan(0);
    ensureRole();
    expect(await foreignOwned()).toEqual([]);
    await roundTrip(testDbUrl(), 'runtime');
  });

  it('mientras la app siga con el dueño, el worker funciona igual después de instalarlo', async () => {
    ensureRole();
    await roundTrip(testDbMigrateUrl(), 'dueno');
  });
});
