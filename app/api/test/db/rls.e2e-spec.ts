import { Client } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/core/prisma/prisma.service.js';
import { AuditService } from '../../src/core/audit/audit.service.js';
import { KnowledgeService } from '../../src/modules/knowledge/knowledge.service.js';
import { TenantDb } from '../../src/core/prisma/tenant-db.js';
import {
  cleanupTenants, createOwnerPrisma, createPg, createPrisma, createTenantWithData, migrateTestDb,
} from './helpers.js';

describe('Row Level Security por tenant (integración)', () => {
  let owner: PrismaClient;
  let prisma: PrismaService;
  let pg: Client;
  let a: Awaited<ReturnType<typeof createTenantWithData>>;
  let b: Awaited<ReturnType<typeof createTenantWithData>>;

  beforeAll(async () => {
    migrateTestDb();
    owner = await createOwnerPrisma();
    prisma = await createPrisma();
    // Cliente dueño: SET ROLE explícito al rol de la app, como en SQL a mano.
    pg = await createPg('owner');
    a = await createTenantWithData(owner, 'A');
    b = await createTenantWithData(owner, 'B');
  });

  afterAll(async () => {
    await pg?.end();
    await prisma?.$disconnect();
    await owner?.$disconnect();
    await cleanupTenants([a?.tenant.id, b?.tenant.id].filter(Boolean));
  });

  it('REQ-039 REQ-040: withTenant(A) solo ve filas de A', async () => {
    const rows = await prisma.withTenant(a.tenant.id, async (tx) => ({
      products: await tx.tenantProduct.findMany(),
      offers: await tx.offer.findMany(),
      channels: await tx.sourceChannel.findMany(),
    }));
    expect(rows.products.length).toBeGreaterThan(0);
    expect(rows.offers.length).toBeGreaterThan(0);
    for (const list of [rows.products, rows.offers, rows.channels]) {
      expect(list.every((r) => r.tenantId === a.tenant.id)).toBe(true);
    }
    expect(rows.offers.map((o) => o.id)).not.toContain(b.offer.id);
  });

  it('REQ-039 REQ-040: withTenant(A) no puede insertar con el tenantId de B', async () => {
    await expect(
      prisma.withTenant(a.tenant.id, (tx) =>
        tx.tenantProduct.create({
          data: { tenantId: b.tenant.id, sku: 'INTRUSO', name: 'Intruso' },
        }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('REQ-040: TenantDb.run aísla las tablas ya existentes y rellena la empresa de la transacción', async () => {
    const db = new TenantDb(prisma);
    const inA = await db.run(a.tenant.id, (tx) => tx.assistantSession.create({ data: { title: 'De A', context: {} } }));
    expect(inA.tenantId).toBe(a.tenant.id);
    expect(await db.run(b.tenant.id, (tx) => tx.assistantSession.findUnique({ where: { id: inA.id } }))).toBeNull();
    const touched = await db.run(b.tenant.id, (tx) =>
      tx.assistantSession.updateMany({ where: { id: inA.id }, data: { title: 'De B' } }),
    );
    expect(touched.count).toBe(0);
    await expect(prisma.assistantSession.create({ data: { title: 'Sin empresa', context: {} } })).rejects.toThrow();
  });

  it('REQ-040: las claves de idempotencia y de aviso se repiten entre empresas, no dentro de una', async () => {
    const db = new TenantDb(prisma);
    const task = { type: 'test', idempotencyKey: 'misma', executor: 'SYSTEM' as const };
    for (const id of [a.tenant.id, b.tenant.id]) {
      await db.run(id, async (tx) => {
        await tx.backgroundTask.create({ data: task });
        await tx.notification.create({ data: { kind: 'RUN_FAILED', title: 'x', dedupeKey: 'misma' } });
        await tx.knowledgeEvent.create({ data: { type: 'T', payload: {}, idempotencyKey: 'misma' } });
        await tx.systemSettings.create({ data: { autonomyPolicies: {}, budgets: {} } });
      });
    }
    await expect(db.run(a.tenant.id, (tx) => tx.backgroundTask.create({ data: task }))).rejects.toThrow(/Unique constraint/);
  });

  it('REQ-040: dos empresas guardan el mismo nodo del cerebro (type + key) sin chocar ni verse', async () => {
    const db = new TenantDb(prisma);
    const node = { type: 'Person' as const, key: 'me', status: 'CONFIRMED' as const, origin: 'SYSTEM' as const };
    // El servicio real, con la transacción de cada empresa como cliente.
    const save = (tenantId: string, label: string) =>
      db.run(tenantId, (tx) => {
        const client = tx as unknown as PrismaService;
        return new KnowledgeService(client, new AuditService(client, db)).upsertNode({ ...node, label }, { kind: 'SYSTEM' });
      });
    const inA = await save(a.tenant.id, 'Yo en A');
    const inB = await save(b.tenant.id, 'Yo en B');
    expect(inB.id).not.toBe(inA.id);
    expect((await save(a.tenant.id, 'Yo en A, otra vez')).id).toBe(inA.id);
    for (const [tenantId, id] of [[a.tenant.id, inA.id], [b.tenant.id, inB.id]]) {
      const seen = await db.run(tenantId, (tx) => tx.knowledgeNode.findMany({ where: { type: 'Person', key: 'me' } }));
      expect(seen.map((n) => n.id)).toEqual([id]);
    }
    await expect(
      db.run(a.tenant.id, (tx) => tx.knowledgeNode.create({ data: { ...node, label: 'Repetido', layer: 'SEMANTIC' } })),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('REQ-040: un canal se enlaza a una competencia de su empresa, nunca a la de otra', async () => {
    const db = new TenantDb(prisma);
    const rival = await db.run(a.tenant.id, (tx) => tx.competitor.create({ data: { tenantId: a.tenant.id, name: 'Rival A' } }));
    const link = (tenantId: string, channelId: string) =>
      db.run(tenantId, (tx) =>
        tx.sourceChannel.update({ where: { id: channelId }, data: { competitorId: rival.id }, include: { competitor: true } }),
      );
    expect((await link(a.tenant.id, a.channel.id)).competitor?.name).toBe('Rival A');
    await expect(link(b.tenant.id, b.channel.id)).rejects.toThrow(/foreign key/i);
    const free = await owner.sourceChannel.findUniqueOrThrow({ where: { id: b.channel.id } });
    expect(free.competitorId).toBeNull();
  });

  it('REQ-040: existen los tipos de agente y de aviso que usan los encargos siguientes', async () => {
    const db = new TenantDb(prisma);
    await db.run(a.tenant.id, async (tx) => {
      for (const kind of ['VIGILAR_PRECIOS', 'INFORME_SEMANAL', 'REPARAR_CANALES'] as const) {
        expect((await tx.agentGoal.create({ data: { kind, title: kind } })).kind).toBe(kind);
      }
      for (const kind of ['CHANNEL_BROKEN', 'RECIPE_PENDING', 'PRICE_CHANGED'] as const) {
        expect((await tx.notification.create({ data: { kind, title: kind } })).kind).toBe(kind);
      }
    });
  });

  it('REQ-039 REQ-040: SQL directo con el rol de la app y app.tenant_id = A no ve filas de B y no inserta en B', async () => {
    await pg.query('BEGIN');
    try {
      await pg.query('SET LOCAL ROLE chismoso_app');
      await pg.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenant.id]);
      const { rows } = await pg.query<{ tenant_id: string }>('SELECT tenant_id FROM offer');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.tenant_id === a.tenant.id)).toBe(true);
      await expect(
        pg.query(
          "INSERT INTO tenant_product (id, tenant_id, sku, name, updated_at) VALUES (gen_random_uuid(), $1, 'X', 'X', now())",
          [b.tenant.id],
        ),
      ).rejects.toThrow(/row-level security/i);
    } finally {
      await pg.query('ROLLBACK');
    }
  });

  it('REQ-039 REQ-040: sin app.tenant_id fijado, el rol de la app ve 0 filas en tablas de negocio', async () => {
    await pg.query('BEGIN');
    try {
      await pg.query('SET LOCAL ROLE chismoso_app');
      const tables = await pg.query<{ relname: string }>(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
          WHERE n.nspname = 'public' AND c.relkind = 'r'
            -- role: sus plantillas (sin empresa) se leen siempre.
            AND c.relname <> 'role'`,
      );
      expect(tables.rows.length).toBeGreaterThan(35);
      for (const { relname: table } of tables.rows) {
        const { rows } = await pg.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`);
        expect({ table, n: rows[0].n }).toEqual({ table, n: '0' });
      }
    } finally {
      await pg.query('ROLLBACK');
    }
  });

  it('REQ-039: el rol de la app no tiene BYPASSRLS ni es superusuario, y es distinto del de migraciones', async () => {
    const { rows } = await pg.query<{ rolbypassrls: boolean; rolsuper: boolean; me: string }>(
      "SELECT rolbypassrls, rolsuper, current_user AS me FROM pg_roles WHERE rolname = 'chismoso_app'",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rolbypassrls: false, rolsuper: false });
    expect(rows[0].me).not.toBe('chismoso_app');
  });

  it('REQ-039: toda tabla con tenant_id tiene RLS activado y forzado', async () => {
    const { rows } = await pg.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id')`,
    );
    expect(rows.length).toBeGreaterThan(15);
    const unprotected = rows.filter((r) => !r.relrowsecurity || !r.relforcerowsecurity).map((r) => r.relname);
    expect(unprotected).toEqual([]);
  });
});
