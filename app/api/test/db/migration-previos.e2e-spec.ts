import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { testDbMigrateUrl } from './helpers.js';

// La migración sobre una base que ya tenía conversaciones, planes y cerebro:
// se recorren las migraciones a mano en una base aparte, con datos en medio.
const FIRST_NEW = '_esquema_mercado';
// Esta llega a bases que ya usan el esquema de mercado: se aplica con filas en él.
const GAPS = '_huecos_y_reglas';
const DIR = join(import.meta.dirname, '../../prisma/migrations');

const TABLES: Record<string, string> = {
  AuditEvent: 'audit_event', BackgroundTask: 'background_task', ActionProposal: 'action_proposal',
  AssistantSession: 'assistant_session', AssistantAttachment: 'assistant_attachment', AssistantMessage: 'assistant_message',
  KnowledgeNode: 'knowledge_node', KnowledgeEdge: 'knowledge_edge', KnowledgeEvent: 'knowledge_event',
  AgentGoal: 'agent_goal', AgentRun: 'agent_run', AgentRunStep: 'agent_run_step', AgentPlan: 'agent_plan',
  AgentPlanStep: 'agent_plan_step', AgentPlanStepAction: 'agent_plan_step_action',
  SystemSettings: 'system_settings', Notification: 'notification',
};

describe('Migración sobre una base con datos previos (integración)', () => {
  const url = new URL(testDbMigrateUrl());
  const dbName = `${url.pathname.slice(1)}_previos`;
  let admin: Client;
  let pg: Client;
  const before: Record<string, Record<string, unknown>[]> = {};
  const beforeGaps: Record<string, Record<string, unknown>[]> = {};

  beforeAll(async () => {
    admin = new Client({ connectionString: url.toString() });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
    const target = new URL(url);
    target.pathname = `/${dbName}`;
    pg = new Client({ connectionString: target.toString() });
    await pg.connect();

    const all = readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    const cut = all.findIndex((name) => name.endsWith(FIRST_NEW));
    if (cut < 0) throw new Error(`falta la migración *${FIRST_NEW}`);
    const apply = async (name: string) => pg.query(readFileSync(join(DIR, name, 'migration.sql'), 'utf8'));
    for (const name of all.slice(0, cut)) await apply(name);
    await seedPrevious(pg);
    for (const old of Object.keys(TABLES)) before[old] = (await pg.query(`SELECT * FROM "${old}"`)).rows;
    const gaps = all.findIndex((name) => name.endsWith(GAPS));
    if (gaps < 0) throw new Error(`falta la migración *${GAPS}`);
    for (const name of all.slice(cut, gaps)) await apply(name);
    await seedMarket(pg);
    for (const table of MARKET_TABLES) beforeGaps[table] = (await pg.query(`SELECT * FROM ${table}`)).rows;
    for (const name of all.slice(gaps)) await apply(name);
  });

  afterAll(async () => {
    await pg?.end();
    await admin?.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin?.end();
  });

  it('REQ-040: toda fila previa sigue igual y pertenece a Ingenius', async () => {
    const { rows: tenants } = await pg.query<{ id: string; slug: string }>('SELECT id, slug FROM tenant WHERE is_principal');
    expect(tenants).toEqual([expect.objectContaining({ slug: 'ingenius' })]);
    for (const [old, table] of Object.entries(TABLES)) {
      const { rows } = await pg.query<Record<string, unknown>>(`SELECT * FROM ${table}`);
      expect(before[old].length, old).toBeGreaterThan(0);
      expect(rows.length, table).toBe(before[old].length);
      for (const row of rows) expect(row.tenant_id, table).toBe(tenants[0].id);
      for (const prev of before[old]) expect(rows, table).toContainEqual(expect.objectContaining(prev));
    }
  });

  it('REQ-040: los huecos se añaden sin cambiar las filas de mercado que ya hubiera', async () => {
    for (const table of MARKET_TABLES) {
      const { rows } = await pg.query<Record<string, unknown>>(`SELECT * FROM ${table}`);
      expect(rows, table).toHaveLength(1);
      expect(rows, table).toEqual([expect.objectContaining(beforeGaps[table][0])]);
    }
    const { rows } = await pg.query('SELECT items_without_price, stats, scheduled_for, user_id FROM scrape_run');
    expect(rows).toEqual([{ items_without_price: 0, stats: {}, scheduled_for: null, user_id: null }]);
    expect((await pg.query('SELECT seen_urls, absent_days, last_absent_on FROM offer')).rows).toEqual([{ seen_urls: [], absent_days: 0, last_absent_on: null }]);
    expect((await pg.query('SELECT count, last_at FROM notification')).rows).toEqual([{ count: 1, last_at: null }]);
  });

  it('REQ-040: el alta de Ingenius queda en UTC aunque la base use otra zona', async () => {
    const { rows } = await pg.query(
      "SELECT abs(extract(epoch FROM created_at - timezone('UTC', now()))) < 600 AS utc FROM tenant WHERE slug = 'ingenius'",
    );
    expect(rows).toEqual([{ utc: true }]);
  });

  it('REQ-098: los eventos previos reciben su origen y quedan solo-añadir', async () => {
    const { rows } = await pg.query('SELECT "actorType" AS actor, origin FROM audit_event ORDER BY action');
    expect(rows).toEqual([
      { actor: 'PERSON', origin: 'WEB' }, { actor: 'AGENT', origin: 'ASISTENTE' }, { actor: 'SYSTEM', origin: 'SISTEMA' },
    ]);
    await expect(pg.query("UPDATE audit_event SET action = 'x'")).rejects.toThrow(/append-only/);
  });

  it('REQ-040: con el rol de la app, otra empresa no ve nada de lo previo', async () => {
    const other = randomUUID();
    await pg.query('BEGIN');
    try {
      await pg.query("INSERT INTO tenant (id, name, slug, updated_at) VALUES ($1, 'Otra', 'otra', now())", [other]);
      await pg.query('SET LOCAL ROLE chismoso_app');
      await pg.query("SELECT set_config('app.tenant_id', $1, true)", [other]);
      for (const table of Object.values(TABLES)) {
        const { rows } = await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
        expect({ table, n: rows[0].n }).toEqual({ table, n: 0 });
      }
    } finally {
      await pg.query('ROLLBACK');
    }
  });
});

const MARKET_TABLES = [
  'source_channel', 'strategy', 'recipe_test', 'scrape_run', 'offer', 'raw_item', 'offer_price_history',
  'offer_product_match', 'store_product', 'store_product_snapshot', 'market_daily_stat', 'exchange_rate',
];

/** Una fila en cada tabla de mercado que toca GAPS, como las dejaría la versión anterior. */
async function seedMarket(pg: Client): Promise<void> {
  const id = (n: number) => `'00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}'`;
  const t = '(SELECT id FROM tenant WHERE is_principal)';
  await pg.query(`
    INSERT INTO market (id, key, name, comparable_unit, updated_at) VALUES (${id(1)}, 'm', 'M', 'USD/W', now());
    INSERT INTO category (id, market_id, name, path, updated_at) VALUES (${id(2)}, ${id(1)}, 'C', 'm/c', now());
    INSERT INTO master_product (id, category_id, brand, model, updated_at) VALUES (${id(3)}, ${id(2)}, 'B', 'X', now());
    INSERT INTO exchange_rate_series (id, key, name, updated_at) VALUES (${id(4)}, 'S', 'S', now());
    INSERT INTO exchange_rate (id, series_id, "from", "to", rate, date, updated_at) VALUES (${id(5)}, ${id(4)}, 'USD', 'CUP', 400, '2026-12-01', now());
    INSERT INTO source_channel (id, tenant_id, name, base_url, type, updated_at) VALUES (${id(6)}, ${t}, 'Canal', 'https://canal.example', 'COMPRAVENTA', now());
    INSERT INTO strategy (id, tenant_id, channel_id, version, json, status, is_active, created_by, approved_by, approved_at, updated_at)
      VALUES (${id(7)}, ${t}, ${id(6)}, 1, '{}', 'APROBADA', true, 'AGENTE', ${id(99)}, now(), now());
    INSERT INTO recipe_test (id, tenant_id, strategy_id, sample, metrics, created_by) VALUES (${id(8)}, ${t}, ${id(7)}, '{}', '{}', 'AGENTE');
    INSERT INTO scrape_run (id, tenant_id, channel_id, strategy_id, updated_at) VALUES (${id(9)}, ${t}, ${id(6)}, ${id(7)}, now());
    INSERT INTO offer (id, tenant_id, channel_id, external_id, title, current_price, currency, updated_at) VALUES (${id(10)}, ${t}, ${id(6)}, 'e1', 'Oferta', 10, 'USD', now());
    INSERT INTO raw_item (id, tenant_id, run_id, url, payload, offer_id, updated_at) VALUES (${id(11)}, ${t}, ${id(9)}, 'https://canal.example/1', '{}', ${id(10)}, now());
    INSERT INTO offer_price_history (id, tenant_id, offer_id, amount, currency, run_id) VALUES (${id(12)}, ${t}, ${id(10)}, 10, 'USD', ${id(9)});
    INSERT INTO offer_product_match (id, tenant_id, offer_id, master_product_id, method, confidence, status, updated_at)
      VALUES (${id(13)}, ${t}, ${id(10)}, ${id(3)}, 'MANUAL', 1, 'CONFIRMADO', now());
    INSERT INTO store_connection (id, tenant_id, base_url, updated_at) VALUES (${id(14)}, ${t}, 'https://tienda.example', now());
    INSERT INTO store_product (id, tenant_id, connection_id, external_id, name, updated_at) VALUES (${id(15)}, ${t}, ${id(14)}, '1', 'Panel', now());
    INSERT INTO store_product_snapshot (id, tenant_id, store_product_id, day, price, currency) VALUES (${id(16)}, ${t}, ${id(15)}, '2026-12-01', 10, 'USD');
    INSERT INTO market_daily_stat (id, tenant_id, day, market_id, offers, sellers, updated_at) VALUES (${id(17)}, ${t}, '2026-12-01', ${id(1)}, 1, 1, now());
  `);
}

async function seedPrevious(pg: Client): Promise<void> {
  await pg.query(`
    INSERT INTO "AuditEvent" (id, "actorType", action, "entityType", "entityId") VALUES
      ('a1', 'PERSON', 'a.persona', 'AgentPlan', 'p1'), ('a2', 'AGENT', 'b.agente', 'AgentPlan', 'p1'),
      ('a3', 'SYSTEM', 'c.sistema', 'AgentPlan', 'p1');
    INSERT INTO "BackgroundTask" (id, type, "idempotencyKey", executor, "updatedAt") VALUES ('t1', 'agent_run', 'k1', 'SYSTEM', now());
    INSERT INTO "ActionProposal" (id, tool, params, summary, risk, hash, "expiresAt") VALUES ('ap1', 'cancel_plan', '{}', 's', 'LOW', 'h', now());
    INSERT INTO "AssistantSession" (id, title, context, "updatedAt") VALUES ('s1', 'Conversación', '{}', now());
    INSERT INTO "AssistantMessage" (id, "sessionId", role, content) VALUES ('m1', 's1', 'USER', 'hola'), ('m2', 's1', 'ASSISTANT', 'hola');
    INSERT INTO "AssistantAttachment" (id, "sessionId", name, mime, "sizeBytes", hash) VALUES ('at1', 's1', 'a.png', 'image/png', 1, 'h');
    INSERT INTO "KnowledgeNode" (id, type, key, label, layer, status, origin, "updatedAt") VALUES
      ('n1', 'Person', 'me', 'Yo', 'SEMANTIC', 'CONFIRMED', 'SYSTEM', now()), ('n2', 'Goal', 'g', 'Meta', 'SEMANTIC', 'CONFIRMED', 'USER', now());
    INSERT INTO "KnowledgeEdge" (id, "fromId", "toId", relation, status, origin, "updatedAt") VALUES ('e1', 'n1', 'n2', 'PURSUES', 'CONFIRMED', 'USER', now());
    INSERT INTO "KnowledgeEvent" (id, type, payload, "idempotencyKey") VALUES ('ke1', 'PLAN_CHANGED', '{}', 'ke1');
    INSERT INTO "AgentGoal" (id, kind, title, "updatedAt") VALUES ('g1', 'CLIENT', 'Meta', now());
    INSERT INTO "AgentRun" (id, "goalId", "backgroundTaskId", "window") VALUES ('r1', 'g1', 't1', 'w');
    INSERT INTO "AgentRunStep" (id, "runId", "order", kind) VALUES ('rs1', 'r1', 1, 'check');
    INSERT INTO "AgentPlan" (id, title, skill, scope, origin, questions, contemplates, limits, budget, hash, "expiresAt", "updatedAt")
      VALUES ('p1', 'Plan', 's', 'agent', 'CHAT', '[]', '{}', '{}', '{}', 'h', now(), now());
    INSERT INTO "AgentPlanStep" (id, "planId", "order", wave, "subagentType", title, instructions, tools, skills)
      VALUES ('ps1', 'p1', 1, 1, 'investigador-web', 'Paso', 'nada', '{}', '{}');
    INSERT INTO "AgentPlanStepAction" (id, "stepId", "toolUseId", tool) VALUES ('pa1', 'ps1', 'u1', 'x');
    INSERT INTO "SystemSettings" (id, "autonomyPolicies", budgets, "updatedAt") VALUES ('singleton', '{}', '{}', now());
    INSERT INTO "Notification" (id, kind, title) VALUES ('no1', 'RUN_FAILED', 'Aviso');
  `);
}
