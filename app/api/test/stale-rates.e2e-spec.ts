// Tasa antigua: un aviso por serie en uso a quien puede registrar otra, y cuenta en el
// Resumen hasta que llega una nueva. Contra Postgres real, como chismoso_api.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { TenantDb } from '../src/core/prisma/tenant-db.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { StaleRatesWorker } from '../src/modules/fx/stale-rates.worker.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, cleanupUsers, createOwnerPrisma } from './db/helpers.js';
import { principalTenantId } from './helpers/owner-session.js';

describe('Tasas antiguas (e2e)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let worker: StaleRatesWorker;
  let principal: string;
  let other: string;
  let seriesId: string;
  let boss: string;
  let seller: string;
  const key = `s14-${randomUUID().slice(0, 8)}`;
  const users: string[] = [];
  const emails: string[] = [];
  // Mediodía UTC: el mismo día en Cuba y en UTC.
  const base = new Date(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  const day = (ago: number) => new Date(base.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
  const as = (cookie: string) => webClient(app).set('Cookie', cookie);
  const notices = async (cookie: string, qs = '') =>
    ((await as(cookie).get(`/notifications?limit=200${qs}`).expect(200)).body as { entityId: string; title: string; body: string; count: number }[]).filter((n) => n.entityId === seriesId);
  const counted = async (cookie: string) =>
    ((await as(cookie).get('/summary').expect(200)).body.attention as { key: string; count: number }[]).find((a) => a.key === 'stale_rates')?.count ?? 0;
  const use = (tenantId: string, usage: 'VENTAS' | 'MERCADO') => owner.tenantRateUsage.create({ data: { tenantId, usage, seriesId } });
  const rate = (ago: number) => owner.exchangeRate.create({ data: { seriesId, from: 'USD', to: 'CUP', rate: 420, date: new Date(`${day(ago)}T00:00:00Z`) } });

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    worker = new StaleRatesWorker(app.get(TenantDb));
    principal = await principalTenantId(owner);
    other = (await createTenant(owner, 'Tasas')).id;
    const people = [await createMember(owner, principal, await templateRoleId(owner, 'dueno')), await createMember(owner, principal, await templateRoleId(owner, 'solo-lectura'))];
    users.push(...people.map((p) => p.id));
    [boss, seller] = await Promise.all(users.map((id) => sessionCookie(id)));
    await owner.tenantRateUsage.deleteMany({ where: { tenantId: principal } });
    seriesId = (await owner.exchangeRateSeries.create({ data: { key, name: 'Serie de prueba' } })).id;
  });
  beforeEach(async () => {
    await owner.notification.deleteMany({ where: { entityId: seriesId } });
    await owner.tenantRateUsage.deleteMany({ where: { seriesId } });
    await owner.exchangeRate.deleteMany({ where: { seriesId } });
  });
  afterAll(async () => {
    await owner.notification.deleteMany({ where: { entityId: seriesId } });
    await owner.tenantRateUsage.deleteMany({ where: { seriesId } });
    await owner.exchangeRate.deleteMany({ where: { seriesId } });
    await owner.exchangeRateSeries.delete({ where: { id: seriesId } });
    await cleanupTenants([other], emails);
    await cleanupUsers(users);
    await app?.close();
    await owner?.$disconnect();
  });

  it('con tres días aún vale; con más, un solo aviso por serie que no se repite', async () => {
    await use(principal, 'VENTAS');
    await use(principal, 'MERCADO');
    await rate(3);
    await worker.tick(base);
    expect(await notices(boss)).toEqual([]);
    // Al día siguiente ya son cuatro; y una semana después, sigue siendo el mismo aviso.
    for (const later of [1, 2, 7]) await worker.tick(new Date(base.getTime() + later * 86_400_000));
    const list = await notices(boss);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: 'La tasa de «Serie de prueba» está antigua', count: 1, body: expect.stringMatching(new RegExp(`${day(3)}.*Ventas, Mercado`)) });
  });

  it('solo lo ve y lo cuenta quien puede cambiarla; al registrar una nueva deja de contar', async () => {
    await use(principal, 'VENTAS');
    await rate(5);
    await worker.tick();
    expect([await counted(boss), await counted(seller)]).toEqual([1, 0]);
    expect(await notices(boss, '&unread=true')).toHaveLength(1);
    expect(await notices(seller)).toEqual([]);
    // Una atrasada que también es antigua no lo arregla: cambia el aviso, y sigue contando.
    await as(boss).post('/fx/rates').send({ seriesKey: key, from: 'USD', to: 'CUP', date: day(4), rate: '425' }).expect(201);
    expect(await counted(boss)).toBe(1);
    expect(await notices(boss, '&unread=true')).toMatchObject([{ body: expect.stringContaining(day(4)) }]);
    await as(boss).post('/fx/rates').send({ seriesKey: key, from: 'USD', to: 'CUP', date: day(0), rate: '430' }).expect(201);
    expect(await counted(boss)).toBe(0);
    expect(await notices(boss, '&unread=true')).toEqual([]);
  });

  it('una serie que nadie usa no avisa; en otra empresa el aviso se retira en la siguiente revisión', async () => {
    await rate(9);
    await worker.tick();
    expect(await owner.notification.count({ where: { entityId: seriesId } })).toBe(0);
    await use(other, 'MERCADO');
    await worker.tick();
    expect(await owner.notification.findMany({ where: { entityId: seriesId } })).toMatchObject([{ tenantId: other, readAt: null }]);
    await rate(0);
    await worker.tick();
    expect(await owner.notification.count({ where: { entityId: seriesId, readAt: null } })).toBe(0);
  });
});
