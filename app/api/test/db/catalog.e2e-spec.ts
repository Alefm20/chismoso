import { Client } from 'pg';
import { createPg, migrateTestDb } from './helpers.js';

// Guardián del catálogo (M02, ronda 2): toda tabla nueva lleva en su migración
// su GRANT explícito y, si tiene tenant_id, ENABLE/FORCE RLS con su política.
// Tablas sin acceso de la app a propósito (login, perfil, invitaciones y reset
// vía funciones SECURITY DEFINER; account/session/verification_token sin uso
// porque Auth.js va con sesión JWT (M04); historia de migraciones):
const NO_APP_ACCESS = ['_prisma_migrations', 'user', 'account', 'session', 'verification_token', 'password_reset_token'];

describe('Catálogo de seguridad de la base (integración)', () => {
  let pg: Client;

  beforeAll(async () => {
    migrateTestDb();
    pg = await createPg('owner');
  });

  afterAll(async () => {
    await pg?.end();
  });

  it('REQ-039: toda tabla de public con tenant_id tiene RLS activado, forzado y al menos una política', async () => {
    const { rows } = await pg.query<{ relname: string; ok: boolean }>(
      `SELECT c.relname,
              c.relrowsecurity AND c.relforcerowsecurity
                AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS ok
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND EXISTS (SELECT 1 FROM pg_attribute a
                       WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)`,
    );
    expect(rows.length).toBeGreaterThan(35);
    expect(rows.filter((r) => !r.ok).map((r) => r.relname)).toEqual([]);
  });

  it('REQ-039: ninguna política deja pasar todo (USING o WITH CHECK simplemente true)', async () => {
    const open = async () => (await pg.query<{ policy: string }>(
      `SELECT tablename || '.' || policyname AS policy FROM pg_policies
        WHERE schemaname = 'public'
          AND (btrim(lower(qual), '() ') = 'true' OR btrim(lower(with_check), '() ') = 'true')`,
    )).rows.map((r) => r.policy);
    expect(await open()).toEqual([]);
    // El propio guardián la vería.
    await pg.query('BEGIN');
    try {
      await pg.query('CREATE POLICY prueba_abierta ON offer USING (true)');
      expect(await open()).toEqual(['offer.prueba_abierta']);
    } finally {
      await pg.query('ROLLBACK');
    }
  });

  it('REQ-039: toda tabla de negocio de public tiene algún GRANT para chismoso_app', async () => {
    const { rows } = await pg.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND NOT c.relname = ANY($1::text[])
          AND NOT has_table_privilege('chismoso_app', c.oid, 'SELECT')`,
      [NO_APP_ACCESS],
    );
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it('REQ-039: chismoso_api solo puede conectarse a la base, no crear schemas en ella', async () => {
    const { rows } = await pg.query<{ connect: boolean; create: boolean }>(
      `SELECT has_database_privilege('chismoso_api', current_database(), 'CONNECT') AS connect,
              has_database_privilege('chismoso_api', current_database(), 'CREATE') AS create`,
    );
    expect(rows[0]).toEqual({ connect: true, create: false });
  });

  it('REQ-039: el schema pgboss existe y es de chismoso_api', async () => {
    const { rows } = await pg.query<{ owner: string }>(
      "SELECT pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = 'pgboss'",
    );
    expect(rows).toEqual([{ owner: 'chismoso_api' }]);
  });

  it('REQ-040: el email de user es único sin distinguir mayúsculas y auth_user_by_email usa índice', async () => {
    const { rows } = await pg.query<{ indexdef: string }>(
      "SELECT indexdef FROM pg_indexes WHERE tablename = 'user' AND indexdef ILIKE '%UNIQUE%lower(email)%'",
    );
    expect(rows).toHaveLength(1);
    await pg.query('BEGIN');
    try {
      await pg.query('SET LOCAL enable_seqscan = off');
      // Misma consulta que el cuerpo de la función (las SECURITY DEFINER no se expanden).
      const plan = await pg.query(
        "EXPLAIN SELECT u.id FROM public.\"user\" u WHERE lower(u.email) = lower('X@Y.Z') AND u.archived_at IS NULL",
      );
      expect(plan.rows.map((r: Record<string, string>) => r['QUERY PLAN']).join('\n')).toMatch(/Index/);
      await pg.query("INSERT INTO \"user\" (id, email, updated_at) VALUES (gen_random_uuid(), 'Caso@Test.Example', now())");
      await expect(
        pg.query("INSERT INTO \"user\" (id, email, updated_at) VALUES (gen_random_uuid(), 'caso@test.example', now())"),
      ).rejects.toThrow(/duplicate key/);
    } finally {
      await pg.query('ROLLBACK');
    }
  });
});
