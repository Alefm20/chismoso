import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { bootApi, createEmptyRole, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { ago, createChannel, createRun } from './helpers/collection-data.js';
import { ensurePgBoss } from './helpers/pgboss.js';

// Estado interno con permiso: base, trabajador y última recogida de la empresa.
describe('GET /health/details (e2e)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let mine: string;
  let other: string;
  let cookie: string;
  let noPermsCookie: string;
  const emails: string[] = [];

  const beat = (seconds: number | null) =>
    seconds === null
      ? owner.$executeRaw`UPDATE pgboss.version SET cron_on = NULL`
      : owner.$executeRaw`UPDATE pgboss.version SET cron_on = now() - make_interval(secs => ${seconds}::float8)`;
  const details = async () => (await webClient(app).get('/health/details').set('Cookie', cookie).expect(200)).body;

  beforeAll(async () => {
    app = await bootApi();
    ensurePgBoss();
    owner = await createOwnerPrisma();
    mine = (await createTenant(owner, 'Salud')).id;
    other = (await createTenant(owner, 'SaludOtra')).id;
    const person = await createMember(owner, mine, await templateRoleId(owner, 'solo-lectura'));
    const noPerms = await createMember(owner, mine, (await createEmptyRole(owner, mine)).id);
    emails.push(person.email, noPerms.email);
    cookie = await sessionCookie(person.id);
    noPermsCookie = await sessionCookie(noPerms.id);
  });

  beforeEach(async () => {
    await beat(5);
    await owner.scrapeRun.deleteMany({ where: { tenantId: { in: [mine, other] } } });
    await owner.sourceChannel.deleteMany({ where: { tenantId: { in: [mine, other] } } });
  });

  afterAll(async () => {
    await cleanupTenants([mine, other].filter(Boolean), emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it('exige sesión y ejecuciones.ver; /health sigue pública y sin datos internos', async () => {
    await webClient(app).get('/health/details').expect(401);
    await webClient(app).get('/health/details').set('Cookie', noPermsCookie).expect(403);
    await beat(3600);
    await webClient(app).get('/health').expect(200).expect({ status: 'ok', db: 'up' });
  });

  it('sin canales diarios no hay nada que vigilar', async () => {
    expect(await details()).toEqual({
      status: 'ok',
      db: 'up',
      worker: { status: 'up', lastSeenAt: expect.any(String) },
      collection: { status: 'not_scheduled', dailyChannels: 0, staleAfterHours: 26, lastSuccessAt: null, lastRun: null },
    });
  });

  it('el trabajador consta parado si pg-boss deja de latir y desconocido si nunca latió', async () => {
    await beat(600);
    const stopped = await details();
    expect(stopped).toMatchObject({ status: 'degraded', worker: { status: 'down' } });
    expect(Date.now() - Date.parse(stopped.worker.lastSeenAt)).toBeGreaterThan(590_000);
    await beat(null);
    expect(await details()).toMatchObject({ status: 'degraded', worker: { status: 'unknown', lastSeenAt: null } });
  });

  it('si pg-boss no está instalado, el trabajador es desconocido y la ruta no falla', async () => {
    await owner.$executeRaw`ALTER TABLE pgboss.version RENAME TO version_aparte`;
    try {
      expect(await details()).toMatchObject({ worker: { status: 'unknown', lastSeenAt: null } });
    } finally {
      await owner.$executeRaw`ALTER TABLE pgboss.version_aparte RENAME TO version`;
    }
  });

  it('distingue la última lectura de la última correcta, y no enseña la de otra empresa', async () => {
    const channel = await createChannel(owner, mine);
    const good = await createRun(owner, channel, { endedAt: ago(20) });
    const failed = await createRun(owner, channel, { endedAt: ago(1), status: 'FALLIDA' });
    await createRun(owner, await createChannel(owner, other), { endedAt: ago(0) });
    expect((await details()).collection).toEqual({
      status: 'ok',
      dailyChannels: 1,
      staleAfterHours: 26,
      lastSuccessAt: good.endedAt!.toISOString(),
      lastRun: { status: 'FALLIDA', startedAt: failed.startedAt.toISOString(), endedAt: failed.endedAt!.toISOString() },
    });
  });

  it('con más de 26 horas sin una correcta, la recogida va con retraso', async () => {
    await createRun(owner, await createChannel(owner, mine), { endedAt: ago(27) });
    expect(await details()).toMatchObject({ status: 'degraded', collection: { status: 'late' } });
  });

  it('un canal recién activado espera su primera lectura', async () => {
    await createChannel(owner, mine);
    expect(await details()).toMatchObject({ status: 'ok', collection: { status: 'waiting', lastSuccessAt: null } });
  });
});
