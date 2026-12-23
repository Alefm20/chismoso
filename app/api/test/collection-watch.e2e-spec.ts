// Aviso si una empresa lleva 26 horas sin una recogida correcta. Módulo real del
// proceso worker, conectado como chismoso_api.
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { CollectionWatchWorker } from '../src/core/health/collection-watch.worker.js';
import { HealthService } from '../src/core/health/health.service.js';
import { JobsService } from '../src/core/jobs/jobs.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { TenantDb } from '../src/core/prisma/tenant-db.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { WorkerModule } from '../src/worker.module.js';
import { createTenant } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma, migrateTestDb, testDbUrl } from './db/helpers.js';
import { ago, createChannel, createRun } from './helpers/collection-data.js';
import { ensurePgBoss } from './helpers/pgboss.js';
import { until } from './helpers/sse.js';

describe('Vigilancia de la recogida (e2e)', () => {
  let moduleRef: TestingModule;
  let owner: PrismaClient;
  let watch: CollectionWatchWorker;
  let a: string;
  let b: string;

  const alerts = (tenantId: string) => owner.notification.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  const count = async (tenantId: string) => (await alerts(tenantId)).length;

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    migrateTestDb();
    ensurePgBoss();
    process.env.DATABASE_URL = testDbUrl();
    owner = await createOwnerPrisma();
    moduleRef = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
    watch = moduleRef.get(CollectionWatchWorker, { strict: false });
  });

  beforeEach(async () => {
    a = (await createTenant(owner, 'VigilaA')).id;
    b = (await createTenant(owner, 'VigilaB')).id;
  });

  afterEach(async () => {
    await cleanupTenants([a, b]);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await moduleRef?.close();
    await owner?.$disconnect();
  });

  it('avisa una vez a toda la empresa, aunque pase muchas veces y con otro proceso a la vez', async () => {
    await createRun(owner, await createChannel(owner, a), { endedAt: ago(30) });
    const twin = new CollectionWatchWorker(moduleRef.get(TenantDb, { strict: false }), moduleRef.get(NotificationsService, { strict: false }));
    await Promise.all([watch.tick(), twin.tick()]);
    await watch.tick();
    expect(await alerts(a)).toMatchObject([
      { kind: 'RUN_FAILED', severity: 'WARNING', userId: null, title: 'Más de 26 horas sin una recogida correcta', link: '/collection', entityType: 'Collection' },
    ]);
    expect(await count(b)).toBe(0);
  });

  it('sin canales que deban leerse a diario no avisa', async () => {
    const old = { endedAt: ago(100) };
    await createRun(owner, await createChannel(owner, a, { dailyHour: null }), old);
    await createRun(owner, await createChannel(owner, a, { archivedAt: new Date() }), old);
    for (const status of ['BORRADOR', 'ANALIZANDO', 'PENDIENTE', 'PAUSADO', 'ARCHIVADO'] as const) {
      await createRun(owner, await createChannel(owner, a, { status }), old);
    }
    await watch.tick();
    expect(await count(a)).toBe(0);
  });

  it('vuelve a avisar en la siguiente incidencia, tras una recogida correcta', async () => {
    const channel = await createChannel(owner, a);
    await createRun(owner, channel, { endedAt: ago(80) });
    await watch.tick();
    const good = await createRun(owner, channel, { endedAt: ago(1) });
    await watch.tick();
    expect(await count(a)).toBe(1);
    await owner.scrapeRun.update({ where: { id: good.id }, data: { endedAt: ago(27) } });
    await watch.tick();
    await watch.tick();
    expect(await count(a)).toBe(2);
  });

  it('solo cuenta una lectura completada, cerrada y con productos', async () => {
    const channel = await createChannel(owner, a, { status: 'CON_ERROR' });
    await createRun(owner, channel, { endedAt: ago(30) });
    await createRun(owner, channel, { endedAt: ago(4), status: 'FALLIDA' });
    await createRun(owner, channel, { endedAt: ago(3), status: 'CANCELADA' });
    await createRun(owner, channel, { endedAt: ago(2), itemsExtracted: 0 });
    await createRun(owner, channel, { endedAt: null, status: 'EN_CURSO' });
    await watch.tick();
    expect(await count(a)).toBe(1);
  });

  it('basta un canal diario al día; la lectura de uno que ya no es diario no cuenta', async () => {
    await createRun(owner, await createChannel(owner, a), { endedAt: ago(30) });
    await createRun(owner, await createChannel(owner, a), { endedAt: ago(2) });
    await createRun(owner, await createChannel(owner, b), { endedAt: ago(30) });
    await createRun(owner, await createChannel(owner, b, { status: 'PAUSADO' }), { endedAt: ago(2) });
    await watch.tick();
    expect([await count(a), await count(b)]).toEqual([0, 1]);
  });

  it('nunca leído: cuenta desde su primer intento o, sin intentos, desde el último cambio del canal', async () => {
    const waiting = await createChannel(owner, a);
    await watch.tick();
    expect(await count(a)).toBe(0);
    await owner.sourceChannel.update({ where: { id: waiting.id }, data: { updatedAt: ago(27) } });
    // Falla cada día desde el principio: que se toque el canal no aplaza el aviso.
    const failing = await createChannel(owner, b);
    await createRun(owner, failing, { endedAt: ago(27), status: 'FALLIDA' });
    await createRun(owner, failing, { endedAt: ago(3), status: 'FALLIDA' });
    await watch.tick();
    await watch.tick();
    expect([await count(a), await count(b)]).toEqual([1, 1]);
    expect((await alerts(b))[0].body).toContain('Todavía no hay ninguna');
  });

  it('el fallo de una empresa no frena a las demás', async () => {
    for (const t of [a, b]) await createRun(owner, await createChannel(owner, t), { endedAt: ago(30) });
    const db = moduleRef.get(TenantDb, { strict: false });
    const run = db.run.bind(db);
    const spy = vi.spyOn(db, 'run').mockImplementation((tenantId, fn) => (tenantId === a ? Promise.reject(new Error('rota')) : run(tenantId, fn)));
    try {
      await watch.tick();
    } finally {
      spy.mockRestore();
    }
    expect([await count(a), await count(b)]).toEqual([0, 1]);
    await watch.tick();
    expect(await count(a)).toBe(1);
  });

  it('el pg-boss del trabajador deja el latido que lee /health/details', async () => {
    await owner.$executeRaw`UPDATE pgboss.version SET cron_on = NULL`;
    const health = new HealthService(moduleRef.get(TenantDb, { strict: false }), moduleRef.get(PrismaService, { strict: false }));
    expect((await health.worker()).status).toBe('unknown');
    await moduleRef.get(JobsService, { strict: false }).onModuleInit();
    await until(async () => (await health.worker()).status === 'up', 'latido de pg-boss', 10_000);
  }, 15_000);
});
