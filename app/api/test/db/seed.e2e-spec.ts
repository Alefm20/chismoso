import { spawnSync } from 'node:child_process';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createOwnerPrisma, migrateTestDb, testDbMigrateUrl } from './helpers.js';

const SEEDED_TABLES = [
  'market', 'category', 'permission', 'role', 'role_permission',
  'tenant', 'user', 'membership', 'exchange_rate_series', 'exchange_rate', 'tenant_rate_usage', 'audit_event',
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

  /** Como si la empresa principal aún no tuviera dueño. */
  async function withoutOwner(fn: () => Promise<void>) {
    const where = { tenant: { isPrincipal: true }, role: { tenantId: null, key: 'dueno' }, archivedAt: null };
    const ids = (await prisma.membership.findMany({ where, select: { id: true } })).map((m) => m.id);
    await prisma.membership.updateMany({ where: { id: { in: ids } }, data: { archivedAt: new Date() } });
    try {
      await fn();
    } finally {
      await prisma.membership.updateMany({ where: { id: { in: ids } }, data: { archivedAt: null } });
    }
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

  it('REQ-096: sin correo ni contraseña carga lo demás, no crea personas y lo dice', () => withoutOwner(async () => {
    const people = async () => { const { user, membership } = await counts(); return { user, membership }; };
    const before = await people();
    const run = runSeed({ SEED_OWNER_EMAIL: '', SEED_OWNER_PASSWORD: '' });
    expect(run).toMatchObject({ status: 0 });
    expect(run.stdout).toMatch(/sin dueño.*SEED_OWNER_EMAIL/i);
    expect(await people()).toEqual(before);
    expect(await prisma.role.count({ where: { tenantId: null, key: 'dueno' } })).toBe(1);
  }));

  it.each([{ SEED_OWNER_EMAIL: '' }, { SEED_OWNER_PASSWORD: '' }])('REQ-096: con solo uno de los dos datos del dueño se para sin escribir: %o', (over) => withoutOwner(async () => {
    const before = await counts();
    const run = runSeed(over);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD van juntos/);
    expect(await counts()).toEqual(before);
  }));

  it.each(['corta-7', 'x'.repeat(201)])('REQ-096: la contraseña inicial va de 8 a 200 caracteres, como en la API', (password) => withoutOwner(async () => {
    const before = await counts();
    const run = runSeed({ SEED_OWNER_PASSWORD: password });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/SEED_OWNER_PASSWORD.*8.*200/);
    expect(run.stdout + run.stderr).not.toContain(password);
    expect(await counts()).toEqual(before);
  }));

  it.each([{ SEED_OWNER_EMAIL: 'otro-dueno@example.com' }, { SEED_OWNER_EMAIL: '' }, { SEED_OWNER_PASSWORD: '' }, { SEED_OWNER_PASSWORD: 'corta-7' }])(
    'REQ-097: con un dueño ya creado, los datos viejos o a medias no crean otro ni paran el arranque: %o', async (over) => {
      const before = await counts();
      const run = runSeed(over);
      expect(run).toMatchObject({ status: 0 });
      expect(run.stderr).toMatch(/ya tiene dueño/);
      expect(run.stdout).not.toMatch(/sin dueño/);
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

  it('no pisa un mercado o una categoría que cambió una persona', async () => {
    const tenant = await prisma.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    const market = await prisma.market.findUniqueOrThrow({ where: { key: 'materiales' } });
    const category = await prisma.category.findUniqueOrThrow({ where: { path: 'materiales/cables' } });
    const edited = [['market', market.id], ['category', category.id]].map(([entityType, entityId]) => ({ tenantId: tenant.id, actorType: 'PERSON' as const, action: 'prueba.editar', entityType, entityId }));
    await prisma.market.update({ where: { id: market.id }, data: { name: 'Otro nombre', attributeSchema: { type: 'object' } } });
    await prisma.category.update({ where: { id: category.id }, data: { name: 'Otra categoría' } });
    await prisma.auditEvent.createMany({ data: edited });
    try {
      expect(runSeed()).toMatchObject({ status: 0 });
      expect(await prisma.market.findUniqueOrThrow({ where: { id: market.id } })).toMatchObject({ name: 'Otro nombre', attributeSchema: { type: 'object' } });
      expect((await prisma.category.findUniqueOrThrow({ where: { id: category.id } })).name).toBe('Otra categoría');
    } finally {
      // La auditoría no se borra: solo aquí, con los disparadores apagados.
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
        await tx.auditEvent.deleteMany({ where: { action: 'prueba.editar' } });
      });
      await prisma.market.update({ where: { id: market.id }, data: { name: market.name, attributeSchema: market.attributeSchema as object } });
      await prisma.category.update({ where: { id: category.id }, data: { name: category.name } });
    }
  });

  it('moneda: USD como base, elTOQUE como tasa de mercado y sus tasas a CUP', async () => {
    const { id, baseCurrency } = await prisma.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    expect(baseCurrency).toBe('USD');
    const use = await prisma.tenantRateUsage.findMany({ where: { tenantId: id, usage: 'MERCADO' }, include: { series: true } });
    expect(use.map((u) => u.series.key)).toEqual(['ELTOQUE']);
    const rates = await prisma.exchangeRate.findMany({ where: { series: { key: 'ELTOQUE' }, to: 'CUP' }, orderBy: [{ date: 'asc' }, { rate: 'desc' }] });
    expect(rates.map((r) => `${r.date.toISOString().slice(0, 10)} ${r.from} ${r.rate.toString()}`)).toEqual([
      '2026-09-29 USD 925', '2026-12-23 EUR 1015', '2026-12-23 USD 970', '2026-12-23 CAD 627.47', '2026-12-23 MXN 52.83',
    ]);
  });

  it('moneda: no pisa una tasa corregida, no resucita una archivada ni cambia lo que eligió la empresa', async () => {
    const tenant = await prisma.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    const rate = (from: string) => prisma.exchangeRate.findFirstOrThrow({ where: { series: { key: 'ELTOQUE' }, from, date: new Date('2026-12-23T00:00:00Z') } });
    const [eur, cad] = [await rate('EUR'), await rate('CAD')];
    const bcc = await prisma.exchangeRateSeries.findUniqueOrThrow({ where: { key: 'BCC' } });
    const use = await prisma.tenantRateUsage.findFirstOrThrow({ where: { tenantId: tenant.id, usage: 'MERCADO' } });
    const before = await counts();
    await prisma.exchangeRate.update({ where: { id: eur.id }, data: { rate: '1' } });
    await prisma.exchangeRate.update({ where: { id: cad.id }, data: { archivedAt: new Date() } });
    await prisma.tenantRateUsage.update({ where: { id: use.id }, data: { seriesId: bcc.id } });
    await prisma.tenant.update({ where: { id: tenant.id }, data: { baseCurrency: 'EUR' } });
    try {
      expect(runSeed()).toMatchObject({ status: 0 });
      expect(await counts()).toEqual(before);
      expect((await rate('EUR')).rate.toString()).toBe('1');
      expect((await rate('CAD')).archivedAt).not.toBeNull();
      expect((await prisma.tenantRateUsage.findUniqueOrThrow({ where: { id: use.id } })).seriesId).toBe(bcc.id);
      expect((await prisma.tenant.findUniqueOrThrow({ where: { id: tenant.id } })).baseCurrency).toBe('EUR');
    } finally {
      await prisma.exchangeRate.update({ where: { id: eur.id }, data: { rate: eur.rate } });
      await prisma.exchangeRate.update({ where: { id: cad.id }, data: { archivedAt: null } });
      await prisma.tenantRateUsage.update({ where: { id: use.id }, data: { seriesId: use.seriesId } });
      await prisma.tenant.update({ where: { id: tenant.id }, data: { baseCurrency: tenant.baseCurrency } });
    }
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
