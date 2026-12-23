import { spawnSync } from 'node:child_process';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createOwnerPrisma, migrateTestDb, testDbMigrateUrl } from './helpers.js';

const SEEDED_TABLES = [
  'market', 'category', 'permission', 'role', 'role_permission',
  'tenant', 'user', 'membership', 'exchange_rate_series',
] as const;

// El mismo dueño que siembran los tests de acceso: en la base solo puede haber uno.
const OWNER = 'dueno-test@example.com';

function runSeed(over: { SEED_OWNER_EMAIL?: string; SEED_OWNER_PASSWORD?: string } = {}) {
  return spawnSync('npm', ['run', 'db:seed'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: testDbMigrateUrl(),
      SEED_OWNER_EMAIL: OWNER,
      SEED_OWNER_PASSWORD: 'solo-para-tests',
      ...over,
    },
  });
}

describe('Seed idempotente (integración)', () => {
  // Los datos del seed son de referencia e idempotentes: se quedan en la base de
  // test igual que las migraciones (otros tests no dependen de su ausencia).
  let prisma: PrismaClient;

  async function counts() {
    const out: Record<string, number> = {};
    for (const t of SEEDED_TABLES) {
      const [{ n }] = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${t}"`);
      out[t] = n;
    }
    return out;
  }

  beforeAll(async () => {
    migrateTestDb();
    prisma = await createOwnerPrisma();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('REQ-040 REQ-042: ejecutar el seed dos veces no duplica ninguna fila', async () => {
    expect(runSeed()).toMatchObject({ status: 0 });
    const first = await counts();
    expect(runSeed()).toMatchObject({ status: 0 });
    expect(await counts()).toEqual(first);
  });

  it('REQ-096: sin correo ni contraseña carga lo demás, no crea personas y lo dice', async () => {
    const people = async () => { const { user, membership } = await counts(); return { user, membership }; };
    const before = await people();
    const run = runSeed({ SEED_OWNER_EMAIL: '', SEED_OWNER_PASSWORD: '' });
    expect(run).toMatchObject({ status: 0 });
    expect(run.stdout).toMatch(/sin dueño.*SEED_OWNER_EMAIL/i);
    expect(await people()).toEqual(before);
    expect(await prisma.role.count({ where: { tenantId: null, key: 'dueno' } })).toBe(1);
  });

  it.each([{ SEED_OWNER_EMAIL: '' }, { SEED_OWNER_PASSWORD: '' }])('REQ-096: con solo uno de los dos datos del dueño se para sin escribir: %o', async (over) => {
    const before = await counts();
    const run = runSeed(over);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD van juntos/);
    expect(await counts()).toEqual(before);
  });

  it.each(['corta-7', 'x'.repeat(201)])('REQ-096: la contraseña inicial va de 8 a 200 caracteres, como en la API', async (password) => {
    const before = await counts();
    const run = runSeed({ SEED_OWNER_PASSWORD: password });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/SEED_OWNER_PASSWORD.*8.*200/);
    expect(run.stdout + run.stderr).not.toContain(password);
    expect(await counts()).toEqual(before);
  });

  it('REQ-097: con un dueño ya creado, otro correo para la semilla en vez de crear otro dueño', async () => {
    const before = await counts();
    const run = runSeed({ SEED_OWNER_EMAIL: 'otro-dueno@example.com' });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/ya tiene dueño/);
    expect(await counts()).toEqual(before);
  });

  it('REQ-097: la semilla reconoce la empresa principal aunque haya cambiado su slug', async () => {
    const principal = await prisma.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    const before = await counts();
    await prisma.tenant.update({ where: { id: principal.id }, data: { slug: 'ingenius-nuevo' } });
    try {
      expect(runSeed()).toMatchObject({ status: 0 });
      expect(await counts()).toEqual(before);
    } finally {
      await prisma.tenant.update({ where: { id: principal.id }, data: { slug: principal.slug } });
    }
  });

  it('REQ-040: el seed crea mercados, series, permisos, roles plantilla y el tenant principal con su dueño', async () => {
    expect(await prisma.market.count()).toBe(4);
    expect((await prisma.exchangeRateSeries.findMany()).map((s) => s.key).sort()).toEqual([
      'BCC', 'ELTOQUE', 'MANUAL', 'METROPOLITANO',
    ]);
    expect(await prisma.role.count({ where: { tenantId: null, isTemplate: true } })).toBe(4);
    for (const key of ['contactos.ver', 'tienda.ver', 'tienda.configurar', 'estudio.ver']) {
      expect(await prisma.permission.count({ where: { key } })).toBe(1);
    }
    const principal = await prisma.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    expect(principal.slug).toBe('ingenius');
    const owner = await prisma.user.findUniqueOrThrow({
      where: { email: OWNER },
      include: { memberships: { include: { role: true } } },
    });
    expect(owner.passwordHash).toBeTruthy();
    expect(owner.passwordHash).not.toContain('solo-para-tests');
    expect(owner.memberships).toEqual([
      expect.objectContaining({ tenantId: principal.id, status: 'ACTIVO', role: expect.objectContaining({ key: 'dueno' }) }),
    ]);
  });

  it('REQ-097: cada rol plantilla lleva exactamente sus permisos', async () => {
    const roles = await prisma.role.findMany({
      where: { tenantId: null, isTemplate: true },
      include: { permissions: { include: { permission: true } } },
    });
    const keys = (role: string) => roles.find((r) => r.key === role)!.permissions.map((p) => p.permission.key).sort();
    const seeded = (await prisma.permission.findMany({ where: { NOT: { key: { startsWith: 'test.' } } } })).map((p) => p.key).sort();
    expect(seeded).toHaveLength(32);
    expect(keys('dueno')).toEqual(seeded);
    const readOnly = seeded.filter((k) => k.endsWith('.ver') && k !== 'contactos.ver');
    expect(keys('solo-lectura')).toEqual(readOnly);
    expect(keys('ventas')).toEqual([...readOnly, 'ia.usar', 'ofertas.editar'].sort());
    expect(keys('compras')).toEqual(
      [...readOnly, 'catalogo.editar', 'competidores.editar', 'contactos.ver', 'ia.usar', 'ofertas.editar', 'tasas.editar'].sort(),
    );
  });

  it('REQ-097: invitar personas es usuarios.gestionar y solo lo tiene el rol dueno', async () => {
    const permission = await prisma.permission.findUniqueOrThrow({
      where: { key: 'usuarios.gestionar' },
      include: { roles: { where: { role: { tenantId: null, isTemplate: true, key: { in: ['dueno', 'compras', 'ventas', 'solo-lectura'] } } }, include: { role: true } } },
    });
    expect(permission.description).toMatch(/Invitar/);
    expect(permission.roles.map((r) => r.role.key)).toEqual(['dueno']);
  });
});
