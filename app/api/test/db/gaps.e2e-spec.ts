import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/core/prisma/prisma.service.js';
import {
  cleanupTenants, createOwnerPrisma, createPg, createPrisma, createTenantWithData, migrateTestDb, type TenantFixture,
} from './helpers.js';

// Columnas, tablas y reglas de *_huecos_y_reglas, que usan los encargos S5 a S14.
describe('Huecos del esquema y reglas de datos (integración)', () => {
  let owner: PrismaClient;
  let app: PrismaService;
  let pg: Client;
  let a: TenantFixture;
  let b: TenantFixture;
  let userId: string;
  const email = `huecos-${randomUUID().slice(0, 8)}@example.com`;

  beforeAll(async () => {
    migrateTestDb();
    owner = await createOwnerPrisma();
    app = await createPrisma();
    pg = await createPg('owner');
    a = await createTenantWithData(owner, 'GA');
    b = await createTenantWithData(owner, 'GB');
    userId = (await owner.user.create({ data: { email } })).id;
  });

  afterAll(async () => {
    await app?.$disconnect();
    await owner?.$disconnect();
    await pg?.end();
    await cleanupTenants([a?.tenant.id, b?.tenant.id].filter(Boolean), [email]);
  });

  /** Ejecuta y deshace: los datos globales de prueba no quedan en la base. */
  async function undone(fn: () => Promise<void>) {
    await pg.query('BEGIN');
    try {
      await fn();
    } finally {
      await pg.query('ROLLBACK');
    }
  }

  const COLUMNS: [table: string, column: string, type: string, required?: boolean][] = [
    ['offer', 'category_id', 'uuid'], ['offer', 'brand', 'text'], ['offer', 'sku', 'text'],
    ['offer', 'seen_urls', 'text[]', true], ['offer', 'absent_days', 'integer', true], ['offer', 'last_absent_on', 'date'],
    ['agent_goal', 'schedule', 'jsonb'], ['agent_goal', 'params', 'jsonb'],
    ['agent_goal', 'budget', 'jsonb'], ['agent_goal', 'paused_reason', 'text'],
    ['agent_plan', 'entity_type', 'text'], ['agent_plan', 'entity_id', 'text'],
    ['store_product_snapshot', 'price_usd', 'numeric(18,4)'],
    ['store_product_snapshot', 'sale_price_usd', 'numeric(18,4)'],
    // La tasa inversa (CUP a USD) lleva 10 decimales: con 4 perdería la precisión.
    ['store_product_snapshot', 'rate', 'numeric(28,10)'], ['offer_price_history', 'rate', 'numeric(28,10)'],
    ['store_product_snapshot', 'rate_date', 'date'], ['store_product_snapshot', 'rate_series', 'text'],
    ['store_product_snapshot', 'price_from', 'numeric(18,4)'], ['store_product_snapshot', 'price_to', 'numeric(18,4)'],
    ['store_product_snapshot', 'price_from_usd', 'numeric(18,4)'], ['store_product_snapshot', 'price_to_usd', 'numeric(18,4)'],
    ['store_product_snapshot', 'available', 'boolean'], ['store_product_snapshot', 'warnings', 'text[]', true],
    ['store_product', 'has_variants', 'boolean', true], ['store_product', 'categories', 'text[]', true],
    ['store_product', 'hidden_at', 'timestamp(3) without time zone'],
    ['store_sync_run', 'catalog_state', '"StoreReadState"'], ['store_sync_run', 'inventory_state', '"StoreReadState"'],
    ['notification', 'count', 'integer', true], ['notification', 'last_at', 'timestamp(3) without time zone'],
    ['scrape_run', 'scheduled_for', 'date'], ['scrape_run', 'user_id', 'uuid'],
    ['scrape_run', 'items_without_price', 'integer', true], ['scrape_run', 'stats', 'jsonb', true],
    ['market_daily_stat', 'min_unit_usd', 'numeric(18,6)'],
    ['market_daily_stat', 'median_unit_usd', 'numeric(18,6)'],
    ['market_daily_stat', 'max_unit_usd', 'numeric(18,6)'],
    ['recipe_test', 'recipe_hash', 'character(64)'], ['recipe_test', 'passed', 'boolean'],
    ['offer_product_match', 'decided_by', 'uuid'],
    ['offer_product_match', 'decided_at', 'timestamp(3) without time zone'],
    ['offer_price_history', 'rate_date', 'date'], ['offer_price_history', 'rate_series', 'text'],
    ['store_product', 'parent_external_id', 'text'],
  ];

  it.each(COLUMNS)('REQ-040: %s.%s es %s y no rompe las filas que ya existan', async (table, column, type, required) => {
    const { rows } = await pg.query<{ type: string; notnull: boolean; hasdef: boolean }>(
      `SELECT format_type(atttypid, atttypmod) AS type, attnotnull AS notnull, atthasdef AS hasdef
         FROM pg_attribute WHERE attrelid = $1::regclass AND attname = $2 AND NOT attisdropped`,
      [`public.${table}`, column],
    );
    expect(rows).toEqual([{ type, notnull: Boolean(required), hasdef: Boolean(required) }]);
  });

  it('REQ-040: existen los índices de las consultas de S5 a S14', async () => {
    const { rows } = await pg.query<{ tablename: string; cols: string }>(
      `SELECT tablename, substring(indexdef from '\\((.*)\\)$') AS cols FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const found = rows.map((r) => `${r.tablename}: ${r.cols}`);
    expect(found).toEqual(expect.arrayContaining([
      'offer: tenant_id, category_id', 'offer: tenant_id, competitor_id',
      'offer_price_history: tenant_id, date', 'offer_price_history: run_id',
      'offer_product_match: master_product_id, status', 'raw_item: offer_id',
    ]));
  });

  it('REQ-054: un solo plan abierto por skill y entidad; cerrado o sin entidad no cuenta', async () => {
    const plan = (over: { entityId?: string; skill?: string; tenantId?: string; status?: 'PROPOSED' | 'NEEDS_ATTENTION' | 'DONE' } = {}) =>
      owner.agentPlan.create({
        data: {
          tenantId: a.tenant.id, title: 'Reparar', skill: 'reparar', scope: 'agent', origin: 'CHAT', questions: [],
          contemplates: [], limits: {}, budget: {}, hash: 'h', expiresAt: new Date(),
          entityType: 'source_channel', entityId: a.channel.id, ...over,
        },
      });
    const first = await plan();
    for (const status of ['PROPOSED', 'APPROVED', 'RUNNING', 'NEEDS_ATTENTION'] as const) {
      await owner.agentPlan.update({ where: { id: first.id }, data: { status } });
      await expect(plan()).rejects.toThrow(/Unique constraint/);
    }
    await plan({ status: 'DONE' });
    await plan({ skill: 'otra' });
    await plan({ tenantId: b.tenant.id });
    await owner.agentPlan.update({ where: { id: first.id }, data: { status: 'DONE' } });
    await plan();
    const loose = { data: { ...(await plan({ skill: 'suelto', entityId: 'x' })), id: undefined, entityId: null, entityType: null, questions: [], limits: {}, budget: {} } };
    await owner.agentPlan.create(loose);
    await owner.agentPlan.create(loose);
  });

  it('REQ-040: una sola lectura programada por canal y día; las manuales no cuentan', async () => {
    const run = { tenantId: a.tenant.id, channelId: a.channel.id, status: 'COMPLETADA' as const };
    const day = { ...run, scheduledFor: new Date('2026-12-23') };
    const created = await owner.scrapeRun.create({ data: day });
    expect(created).toMatchObject({ userId: null, itemsWithoutPrice: 0, stats: {} });
    await expect(owner.scrapeRun.create({ data: day })).rejects.toThrow(/Unique constraint/);
    await owner.scrapeRun.create({ data: { ...day, scheduledFor: new Date('2026-12-24') } });
    await owner.scrapeRun.create({ data: { ...run, userId } });
    await owner.scrapeRun.create({ data: { ...run, userId } });
  });

  it('REQ-097: una sola empresa principal, y la app no cambia el slug', async () => {
    await expect(
      owner.tenant.create({ data: { name: 'Otra', slug: `t-otra-${randomUUID().slice(0, 8)}`, isPrincipal: true } }),
    ).rejects.toThrow(/Unique constraint/);
    await expect(
      app.withTenant(a.tenant.id, (tx) => tx.tenant.update({ where: { id: a.tenant.id }, data: { slug: 'otro' } })),
    ).rejects.toThrow(/permission denied/);
  });

  it('REQ-040: un solo emparejamiento confirmado por oferta', async () => {
    await undone(async () => {
      const id = () => randomUUID();
      const [market, category, p1, p2] = [id(), id(), id(), id()];
      await pg.query("INSERT INTO market (id, key, name, comparable_unit, updated_at) VALUES ($1, $2, 'x', 'x', now())", [market, `m-${market}`]);
      await pg.query("INSERT INTO category (id, market_id, name, path, updated_at) VALUES ($1, $2, 'x', $3, now())", [category, market, `p/${category}`]);
      for (const p of [p1, p2]) {
        await pg.query(
          "INSERT INTO master_product (id, category_id, brand, model, updated_at) VALUES ($1, $2, 'B', $3, now())",
          [p, category, p],
        );
      }
      const match = (product: string, status: string) => pg.query(
        `INSERT INTO offer_product_match (id, tenant_id, offer_id, master_product_id, method, confidence, status, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, (enum_range(NULL::"MatchMethod"))[1], 1, $4::"MatchStatus", now())`,
        [a.tenant.id, a.offer.id, product, status],
      );
      await match(p1, 'CONFIRMADO');
      await pg.query('SAVEPOINT s');
      await expect(match(p2, 'CONFIRMADO')).rejects.toThrow(/duplicate key/);
      await pg.query('ROLLBACK TO s');
      await match(p2, 'PENDIENTE');
    });
  });

  it('RULE-019: una receta solo se activa aprobada por una persona', async () => {
    const data = {
      tenantId: a.tenant.id, channelId: a.channel.id, version: 90, json: {}, createdBy: 'AGENTE' as const,
      isActive: true, status: 'APROBADA' as const, approvedBy: userId, approvedAt: new Date(),
    };
    for (const missing of [{ status: 'PROPUESTA' as const }, { approvedBy: null }, { approvedAt: null }]) {
      await expect(owner.strategy.create({ data: { ...data, ...missing } })).rejects.toThrow(/strategy_active_approved_check/);
    }
    const ok = await owner.strategy.create({ data });
    await expect(owner.strategy.update({ where: { id: ok.id }, data: { status: 'RETIRADA' } })).rejects.toThrow(/strategy_active_approved_check/);
    await owner.strategy.update({ where: { id: ok.id }, data: { status: 'RETIRADA', isActive: false } });
  });

  it('REQ-040: una tasa de cambio es mayor que cero', async () => {
    await undone(async () => {
      const series = randomUUID();
      await pg.query(
        'INSERT INTO exchange_rate_series (id, key, name, updated_at) VALUES ($1, $2, \'x\', now())', [series, `s-${series}`],
      );
      for (const rate of ['0', '-1']) {
        await pg.query('SAVEPOINT s');
        await expect(pg.query(
          `INSERT INTO exchange_rate (id, series_id, "from", "to", rate, date, updated_at)
           VALUES (gen_random_uuid(), $1, 'USD', 'CUP', $2, '2026-12-23', now())`, [series, rate],
        )).rejects.toThrow(/exchange_rate_rate_positive_check/);
        await pg.query('ROLLBACK TO s');
      }
    });
  });

  it('REQ-040: el tipo de aviso PASSWORD_RESET_REQUESTED existe y un aviso cuenta 1 vez por defecto', async () => {
    const n = await owner.notification.create({
      data: { tenantId: a.tenant.id, kind: 'PASSWORD_RESET_REQUESTED', title: 'Recuperación pedida' },
    });
    expect(n).toMatchObject({ count: 1, lastAt: null });
  });

  it('REQ-039: cada persona marca un aviso como leído solo dentro de su empresa', async () => {
    const notice = (tenantId: string) => owner.notification.create({ data: { tenantId, kind: 'RUN_FAILED', title: 'Aviso' } });
    const [inA, inB] = [await notice(a.tenant.id), await notice(b.tenant.id)];
    const read = (notificationId: string, tenantId: string) => ({ notificationId, tenantId, userId });
    await owner.notificationRead.create({ data: read(inB.id, b.tenant.id) });

    await app.withTenant(a.tenant.id, async (tx) => {
      // Marcar dos veces no falla ni duplica.
      await tx.notificationRead.createMany({ data: [read(inA.id, a.tenant.id)], skipDuplicates: true });
      await tx.notificationRead.createMany({ data: [read(inA.id, a.tenant.id)], skipDuplicates: true });
      expect((await tx.notificationRead.findMany()).map((r) => r.notificationId)).toEqual([inA.id]);
    });
    await expect(
      app.withTenant(a.tenant.id, (tx) => tx.notificationRead.createMany({ data: [read(inA.id, b.tenant.id)] })),
    ).rejects.toThrow(/row-level security/i);
    expect(await app.notificationRead.count()).toBe(0);
    await expect(app.withTenant(a.tenant.id, (tx) => tx.notificationRead.deleteMany())).rejects.toThrow(/permission denied/);

    // Borrar el aviso se lleva sus lecturas.
    await app.withTenant(a.tenant.id, (tx) => tx.notification.delete({ where: { id: inA.id } }));
    expect(await owner.notificationRead.count({ where: { notificationId: inA.id } })).toBe(0);
  });

  it('REQ-096: aceptar una invitación y pedir una contraseña fechan en UTC, sea cual sea la zona de la sesión', async () => {
    await undone(async () => {
      await pg.query("SET LOCAL TIME ZONE 'America/Havana'");
      const role = randomUUID();
      const invited = `inv-${role}@example.com`;
      await pg.query("INSERT INTO role (id, tenant_id, key, name, updated_at) VALUES ($1, $2, 'inv', 'x', now())", [role, a.tenant.id]);
      await pg.query(
        `INSERT INTO invitation (id, tenant_id, email, role_id, token_hash, expires_at, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, timezone('UTC', now()) + interval '1 day', now())`,
        [a.tenant.id, invited, role, `h-${role}`],
      );
      await pg.query("SELECT * FROM auth_accept_invitation($1, 'Persona', 'hash-de-prueba')", [`h-${role}`]);
      await pg.query('SELECT auth_create_password_reset($1, $2)', [invited, `r-${role}`]);
      const { rows } = await pg.query(
        `SELECT u.created_at = timezone('UTC', now())::timestamp(3) AS usuario,
                m.created_at = timezone('UTC', now())::timestamp(3) AS membresia,
                t.created_at = timezone('UTC', now())::timestamp(3) AS token
           FROM "user" u JOIN membership m ON m.user_id = u.id JOIN password_reset_token t ON t.user_id = u.id
          WHERE u.email = $1`, [invited],
      );
      expect(rows).toEqual([{ usuario: true, membresia: true, token: true }]);
    });
  });

  it('user.last_login_at no existe: ningún encargo la usa', async () => {
    const { rows } = await pg.query("SELECT 1 FROM information_schema.columns WHERE table_name = 'user' AND column_name = 'last_login_at'");
    expect(rows).toEqual([]);
  });
});
