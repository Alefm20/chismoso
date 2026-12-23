import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaService } from '../../src/core/prisma/prisma.service.js';

// Integración contra Postgres real:
// - DATABASE_URL_TEST: dueño de las tablas (migraciones, fixtures, limpieza).
//   En local suele ser superusuario y se salta RLS: no sirve para probar aislamiento.
// - DATABASE_URL_TEST_RUNTIME: rol de runtime chismoso_api (sin BYPASSRLS). Si
//   falta, la misma base con ese usuario y sin contraseña (Postgres local).
export function testDbMigrateUrl(): string {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error('DATABASE_URL_TEST no está definida (ver .env.example)');
  if (!new URL(url).pathname.includes('_test')) throw new Error('DATABASE_URL_TEST no apunta a una base de pruebas');
  return url;
}
export function testDbUrl(): string {
  if (process.env.DATABASE_URL_TEST_RUNTIME) return process.env.DATABASE_URL_TEST_RUNTIME;
  const url = new URL(testDbMigrateUrl());
  url.username = 'chismoso_api';
  url.password = '';
  return url.toString();
}

export function migrateTestDb(): void {
  execSync('npx prisma migrate deploy', {
    stdio: 'ignore',
    env: { ...process.env, DATABASE_URL: testDbMigrateUrl() },
  });
}

/** PrismaService real, conectado como en producción (rol de runtime). */
export async function createPrisma(): Promise<PrismaService> {
  const config = { getOrThrow: () => testDbUrl() } as unknown as ConfigService;
  const prisma = new PrismaService(config);
  await prisma.$connect();
  return prisma;
}

/** Cliente con el rol dueño: crea fixtures saltándose RLS. */
export async function createOwnerPrisma(): Promise<PrismaClient> {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDbMigrateUrl() }) });
  await prisma.$connect();
  return prisma;
}

/** Cliente pg directo; por defecto con el rol de runtime. */
export async function createPg(as: 'runtime' | 'owner' = 'runtime'): Promise<Client> {
  const client = new Client({ connectionString: as === 'runtime' ? testDbUrl() : testDbMigrateUrl() });
  await client.connect();
  return client;
}

export type TenantFixture = Awaited<ReturnType<typeof createTenantWithData>>;

/** Crea un tenant con un SKU, un canal y una oferta (rol dueño, sin RLS). */
export async function createTenantWithData(owner: PrismaClient, label: string) {
  const suffix = randomUUID().slice(0, 8);
  const tenant = await owner.tenant.create({
    data: { name: `Tenant ${label}`, slug: `t-${label.toLowerCase()}-${suffix}` },
  });
  await owner.tenantProduct.create({
    data: { tenantId: tenant.id, sku: `SKU-${label}`, name: `Producto ${label}` },
  });
  const channel = await owner.sourceChannel.create({
    data: {
      tenantId: tenant.id,
      name: `Canal ${label}`,
      baseUrl: `https://${label.toLowerCase()}-${suffix}.example`,
      type: 'COMPRAVENTA',
    },
  });
  const offer = await owner.offer.create({
    data: {
      tenantId: tenant.id,
      channelId: channel.id,
      externalId: `ext-${label}`,
      title: `Oferta ${label}`,
      currentPrice: '100.5000',
      currency: 'USD',
    },
  });
  return { tenant, channel, offer };
}

const TENANT_TABLES = [
  'assistant_message', 'assistant_attachment', 'assistant_session', 'action_proposal', 'notification_read', 'notification',
  'agent_plan_step_action', 'agent_plan_step', 'agent_plan', 'agent_run_step', 'agent_run', 'agent_goal',
  'background_task', 'knowledge_edge', 'knowledge_node', 'knowledge_event', 'system_settings',
  'market_daily_stat', 'market_report', 'store_product_snapshot', 'store_product', 'store_sync_run',
  'store_connection', 'recipe_test',
  'offer_product_match', 'classification_label', 'cleaning_rule', 'offer_price_history', 'raw_item',
  'offer', 'scrape_run', 'strategy', 'source_channel', 'competitor_contact', 'competitor',
  'tenant_rate_usage', 'tenant_product', 'audit_event', 'invitation', 'membership',
];

/**
 * Borra todo lo creado para los tenants dados (y los usuarios indicados).
 * Con session_replication_role = replica los triggers append-only no saltan:
 * solo lo puede hacer el dueño, nunca la app.
 */
export async function cleanupTenants(tenantIds: string[], userEmails: string[] = []): Promise<void> {
  if (tenantIds.length === 0 && userEmails.length === 0) return;
  const pg = await createPg('owner');
  try {
    await pg.query('BEGIN');
    await pg.query('SET LOCAL session_replication_role = replica');
    for (const t of TENANT_TABLES) {
      await pg.query(`DELETE FROM ${t} WHERE tenant_id = ANY($1::uuid[])`, [tenantIds]);
    }
    await pg.query(
      'DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE tenant_id = ANY($1::uuid[]))',
      [tenantIds],
    );
    await pg.query('DELETE FROM role WHERE tenant_id = ANY($1::uuid[])', [tenantIds]);
    await pg.query('DELETE FROM tenant WHERE id = ANY($1::uuid[])', [tenantIds]);
    await pg.query('DELETE FROM password_reset_token WHERE user_id IN (SELECT id FROM "user" WHERE email = ANY($1::text[]))', [userEmails]);
    await pg.query('DELETE FROM "user" WHERE email = ANY($1::text[])', [userEmails]);
    await pg.query('COMMIT');
  } finally {
    await pg.end();
  }
}

const PERSON_TABLES = [
  'assistant_session', 'action_proposal', 'agent_plan', 'agent_goal', 'background_task',
  'notification_read', 'notification', 'knowledge_node', 'knowledge_event',
];

/** Borra personas de prueba de una empresa que se conserva (y su auditoría). */
export async function cleanupUsers(userIds: string[]): Promise<void> {
  const pg = await createPg('owner');
  try {
    await pg.query('BEGIN');
    // Antes de apagar los triggers, para que lo que cuelga caiga en cascada.
    await pg.query('DELETE FROM agent_run WHERE "goalId" IN (SELECT id FROM agent_goal WHERE user_id = ANY($1::uuid[]))', [userIds]);
    for (const t of PERSON_TABLES) await pg.query(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [userIds]);
    await pg.query('SET LOCAL session_replication_role = replica');
    await pg.query('DELETE FROM audit_event WHERE user_id = ANY($1::uuid[])', [userIds]);
    await pg.query('DELETE FROM password_reset_token WHERE user_id = ANY($1::uuid[])', [userIds]);
    await pg.query('DELETE FROM membership WHERE user_id = ANY($1::uuid[])', [userIds]);
    await pg.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [userIds]);
    await pg.query('COMMIT');
  } finally {
    await pg.end();
  }
}
