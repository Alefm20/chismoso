import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/core/prisma/prisma.service.js';
import {
  cleanupTenants, createOwnerPrisma, createPg, createPrisma, createTenantWithData,
  migrateTestDb, TenantFixture,
} from './helpers.js';

// Endurecimiento del rol de la app (M02, ronda 1 de revisión).
describe('Rol de runtime y permisos mínimos (integración)', () => {
  let owner: PrismaClient;
  let prisma: PrismaService;
  let pg: Client;
  let a: TenantFixture;
  let b: TenantFixture;
  let templateRoleId: string;
  let roleB: string;
  let permissionId: string;
  const email = `login-${randomUUID().slice(0, 8)}@example.com`;
  let userId: string;

  beforeAll(async () => {
    migrateTestDb();
    owner = await createOwnerPrisma();
    prisma = await createPrisma();
    pg = await createPg('runtime');
    a = await createTenantWithData(owner, 'HA');
    b = await createTenantWithData(owner, 'HB');
    templateRoleId = (await owner.role.create({
      data: { key: `tpl-${randomUUID().slice(0, 8)}`, name: 'Plantilla test', isTemplate: true },
    })).id;
    roleB = (await owner.role.create({ data: { tenantId: b.tenant.id, key: 'rb', name: 'Rol B' } })).id;
    permissionId = (await owner.permission.upsert({
      where: { key: 'test.permiso' }, update: {}, create: { key: 'test.permiso', description: 'test' },
    })).id;
    userId = (await owner.user.create({ data: { email, passwordHash: 'scrypt$hash-de-test' } })).id;
    const roleA = await owner.role.create({ data: { tenantId: a.tenant.id, key: 'ra', name: 'Rol A' } });
    await owner.membership.create({ data: { userId, tenantId: a.tenant.id, roleId: roleA.id, status: 'ACTIVO' } });
  });

  afterAll(async () => {
    await pg?.end();
    await prisma?.$disconnect();
    if (owner) {
      await owner.role.deleteMany({ where: { id: templateRoleId } });
      await owner.$disconnect();
    }
    await cleanupTenants([a?.tenant.id, b?.tenant.id].filter(Boolean), [email]);
  });

  it('REQ-039: la conexión de runtime no es superusuario ni tiene BYPASSRLS y no es el dueño', async () => {
    const { rows } = await pg.query<{ me: string; rolsuper: boolean; rolbypassrls: boolean; owner: string }>(
      `SELECT current_user AS me, r.rolsuper, r.rolbypassrls,
              (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE relname = 'offer') AS owner
         FROM pg_roles r WHERE r.rolname = current_user`,
    );
    expect(rows[0]).toMatchObject({ me: 'chismoso_api', rolsuper: false, rolbypassrls: false });
    expect(rows[0].owner).not.toBe('chismoso_api');
  });

  it('REQ-039: con el rol de runtime y sin withTenant, una tabla de negocio devuelve 0 filas', async () => {
    expect(await prisma.offer.count()).toBe(0);
    expect(await prisma.tenantProduct.count()).toBe(0);
    const { rows } = await pg.query<{ n: number }>('SELECT count(*)::int AS n FROM membership');
    expect(rows[0].n).toBe(0);
  });

  it('REQ-039: auth_memberships_for_user devuelve solo tenant_id, role_id y status sin tenant fijado', async () => {
    const { rows, fields } = await pg.query('SELECT * FROM auth_memberships_for_user($1)', [userId]);
    expect(fields.map((f) => f.name)).toEqual(['tenant_id', 'role_id', 'status']);
    expect(rows).toEqual([expect.objectContaining({ tenant_id: a.tenant.id, status: 'ACTIVO' })]);
  });

  it('REQ-039: auth_user_by_email devuelve id, password_hash, status y session_version (M04)', async () => {
    const { rows, fields } = await pg.query('SELECT * FROM auth_user_by_email($1)', [email.toUpperCase()]);
    expect(fields.map((f) => f.name)).toEqual(['id', 'password_hash', 'status', 'session_version']);
    expect(rows).toEqual([{ id: userId, password_hash: 'scrypt$hash-de-test', status: 'ACTIVO', session_version: 1 }]);
  });

  it('REQ-039: toda función SECURITY DEFINER fija search_path vacío y solo la ejecuta su rol', async () => {
    const { rows } = await pg.query<{ name: string; config: string[] | null; grantees: string[] }>(
      `SELECT p.proname AS name, p.proconfig AS config,
              ARRAY(SELECT DISTINCT CASE x.grantee WHEN 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END
                      FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee <> p.proowner ORDER BY 1) AS grantees
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`,
    );
    const app = [
      'app_active_tenant_ids', 'app_tenant_member_users', 'auth_accept_invitation', 'auth_consume_password_reset',
      'auth_create_password_reset', 'auth_invitation_preview', 'auth_memberships_for_user', 'auth_revoke_sessions',
      'auth_user_by_email', 'auth_user_profile', 'auth_user_tenants',
    ];
    const expected = [
      ...app.map((name) => ({ name, config: ['search_path=""'], grantees: ['chismoso_app'] })),
      { name: 'app_current_tenant_is_principal', config: ['search_path=""'], grantees: ['chismoso_global_admin'] },
    ];
    expect(rows).toEqual(expect.arrayContaining(expected));
    expect(rows).toHaveLength(expected.length); // una nueva se añade aquí a propósito
  });

  it('REQ-039: la app no lee la tabla user (ni password_hash)', async () => {
    await expect(pg.query('SELECT password_hash FROM "user"')).rejects.toThrow(/permission denied/);
    await expect(pg.query('SELECT id FROM "user"')).rejects.toThrow(/permission denied/);
  });

  it('REQ-039: la app no puede escribir en tablas globales (market)', async () => {
    await expect(
      pg.query("INSERT INTO market (id, key, name, comparable_unit, updated_at) VALUES (gen_random_uuid(), 'x', 'x', 'x', now())"),
    ).rejects.toThrow(/permission denied/);
    await expect(pg.query("UPDATE market SET name = 'x'")).rejects.toThrow(/permission denied/);
    const { rows } = await pg.query('SELECT count(*)::int AS n FROM market');
    expect(rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('REQ-039: el tenant A no puede asignar permisos a un rol plantilla ni a un rol de B, pero sí leer las plantillas', async () => {
    const insert = (roleId: string) =>
      prisma.withTenant(a.tenant.id, (tx) => tx.rolePermission.create({ data: { roleId, permissionId } }));
    await expect(insert(templateRoleId)).rejects.toThrow(/row-level security/i);
    await expect(insert(roleB)).rejects.toThrow(/row-level security|foreign key/i);
    await owner.rolePermission.create({ data: { roleId: templateRoleId, permissionId } });
    const visible = await prisma.withTenant(a.tenant.id, (tx) =>
      tx.rolePermission.findMany({ where: { roleId: templateRoleId } }),
    );
    expect(visible).toHaveLength(1);
    const deleted = await prisma.withTenant(a.tenant.id, (tx) =>
      tx.rolePermission.deleteMany({ where: { roleId: templateRoleId } }),
    );
    expect(deleted.count).toBe(0);
  });

  it('REQ-039: withTenant rechaza un id no válido sin repetir el valor recibido', async () => {
    await expect(prisma.withTenant("x' OR 1=1", async () => 1)).rejects.toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('OR 1=1') }),
    );
  });

  it('REQ-096: auth_revoke_sessions sube la versión de sesión sin dar acceso a la tabla user', async () => {
    const { rows } = await pg.query<{ v: number }>('SELECT auth_revoke_sessions($1) AS v', [userId]);
    expect(rows[0].v).toBe(2);
    const profile = await pg.query('SELECT session_version FROM auth_user_profile($1)', [userId]);
    expect(profile.rows).toEqual([{ session_version: 2 }]);
  });

  it('REQ-040: app_active_tenant_ids da solo ids de empresas activas, para que los trabajadores las recorran', async () => {
    await owner.tenant.update({ where: { id: b.tenant.id }, data: { status: 'SUSPENDIDO' } });
    const { rows, fields } = await pg.query<{ id: string }>('SELECT * FROM app_active_tenant_ids()');
    expect(fields.map((f) => f.name)).toEqual(['id']);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(a.tenant.id);
    expect(ids).not.toContain(b.tenant.id);
  });

  it('REQ-097: una empresa cambia sus datos, pero no puede hacerse principal', async () => {
    const update = (data: { name?: string; isPrincipal?: boolean }) =>
      prisma.withTenant(a.tenant.id, (tx) => tx.tenant.update({ where: { id: a.tenant.id }, data }));
    await expect(update({ name: 'Nombre nuevo' })).resolves.toMatchObject({ name: 'Nombre nuevo' });
    await expect(update({ isPrincipal: true })).rejects.toThrow(/permission denied/);
  });

  it('REQ-040: los datos globales solo se escriben con chismoso_global_admin y desde la empresa principal', async () => {
    const write = async (tenantId: string) => {
      await pg.query('BEGIN');
      try {
        await pg.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await pg.query('SET LOCAL ROLE chismoso_global_admin');
        await pg.query(
          "INSERT INTO market (id, key, name, comparable_unit, updated_at) VALUES (gen_random_uuid(), 'test-global', 'x', 'x', now())",
        );
      } finally {
        await pg.query('ROLLBACK');
      }
    };
    await expect(write(a.tenant.id)).rejects.toThrow(/Solo el tenant principal/);
    const principal = await owner.tenant.findFirstOrThrow({ where: { slug: 'ingenius' } });
    await expect(write(principal.id)).resolves.toBeUndefined();
  });
});
