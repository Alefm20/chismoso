// S14-A · El Resumen y los avisos del mercado: cada persona ve lo de su rol y su
// empresa, y lo que se repite se agrupa. Contra Postgres real, como chismoso_api.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { TenantDb } from '../src/core/prisma/tenant-db.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { raiseNotice } from '../src/modules/notifications/grouped-notice.js';
import { MAX_PRICE_NOTICES, priceNotices, recipeNotice } from '../src/modules/notifications/market-notices.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { createChannel, createRun } from './helpers/collection-data.js';
import request from 'supertest';

describe('Resumen y avisos del mercado (e2e)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let db: TenantDb;
  let a: string;
  let b: string;
  let categoryId: string;
  let boss: string;
  let bossId: string;
  let plain: string;
  let stranger: string;
  const emails: string[] = [];
  const masters: string[] = [];
  const as = (cookie: string) => webClient(app).set('Cookie', cookie);
  const get = async (cookie: string, path: string) => (await as(cookie).get(path).expect(200)).body;
  const daysAgo = (n: number) => new Date(new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10));

  /** Oferta que pasa de `from` a `to`, emparejada con un producto nuestro si se pide. */
  async function changed(channelId: string, runId: string, opts: { ours?: boolean; from?: string; to?: string; status?: 'CONFIRMADO' | 'PENDIENTE' } = {}) {
    const { from = '130', to = '125' } = opts;
    const offer = await owner.offer.create({ data: { tenantId: a, channelId, externalId: randomUUID(), title: 'Panel de otra tienda', currentPrice: to, currency: 'USD' } });
    await owner.offerPriceHistory.create({ data: { tenantId: a, offerId: offer.id, amount: from, currency: 'USD', amountUsd: from, date: daysAgo(3) } });
    await owner.offerPriceHistory.create({ data: { tenantId: a, offerId: offer.id, amount: to, currency: 'USD', amountUsd: to, date: daysAgo(1), runId } });
    if (!opts.ours) return { offer, product: null };
    const master = await owner.masterProduct.create({ data: { categoryId, brand: 'S14', model: randomUUID() } });
    masters.push(master.id);
    const product = await owner.tenantProduct.create({ data: { tenantId: a, masterProductId: master.id, sku: randomUUID().slice(0, 8), name: 'Panel nuestro' } });
    await owner.offerProductMatch.create({ data: { tenantId: a, offerId: offer.id, masterProductId: master.id, method: 'MANUAL', confidence: 1, status: opts.status ?? 'CONFIRMADO' } });
    return { offer, product };
  }

  beforeAll(async () => {
    app = await bootApi();
    db = app.get(TenantDb);
    owner = await createOwnerPrisma();
    categoryId = (await owner.category.findFirstOrThrow({ where: { archivedAt: null } })).id;
  });
  beforeEach(async () => {
    a = (await createTenant(owner, 'ResumenA')).id;
    b = (await createTenant(owner, 'ResumenB')).id;
    const dueno = await templateRoleId(owner, 'dueno');
    // Ve el resumen y los avisos, pero nada del mercado.
    const few = await owner.role.create({ data: { tenantId: a, key: `poco-${randomUUID().slice(0, 6)}`, name: 'Poco' } });
    for (const key of ['empresa.ver', 'avisos.ver']) {
      await owner.rolePermission.create({ data: { roleId: few.id, permissionId: (await owner.permission.findFirstOrThrow({ where: { key } })).id } });
    }
    const people = [await createMember(owner, a, dueno), await createMember(owner, a, few.id), await createMember(owner, b, dueno)];
    emails.push(...people.map((p) => p.email));
    bossId = people[0].id;
    [boss, plain, stranger] = await Promise.all(people.map((p) => sessionCookie(p.id)));
  });
  afterEach(async () => {
    await cleanupTenants([a, b], emails.splice(0));
    await owner.masterProduct.deleteMany({ where: { id: { in: masters.splice(0) } } });
  });
  afterAll(async () => {
    await app?.close();
    await owner?.$disconnect();
  });

  it('enseña cambios de precio, canales con problemas y pendientes; los nuestros primero', async () => {
    const channel = await createChannel(owner, a, { name: 'Tienda rota', health: 'ROTO', status: 'CON_ERROR' });
    await createChannel(owner, a, { name: 'Tienda bien', health: 'OK' });
    await createChannel(owner, a, { name: 'Pausada', health: 'ROTO', status: 'PAUSADO' });
    const run = await createRun(owner, channel, { endedAt: new Date(), status: 'FALLIDA', errors: [{ code: 'BLOCKED', message: 'El sitio bloquea la lectura', url: null }] });
    const { offer, product } = await changed(channel.id, run.id, { ours: true });
    await changed(channel.id, run.id, { from: '10', to: '20' });
    await changed(channel.id, run.id, { ours: true, status: 'PENDIENTE' });
    await owner.strategy.create({ data: { tenantId: a, channelId: channel.id, version: 1, json: {}, status: 'PROPUESTA', createdBy: 'AGENTE' } });

    await owner.strategy.create({ data: { tenantId: a, channelId: channel.id, version: 2, json: {}, status: 'PROPUESTA', createdBy: 'AGENTE' } });

    const body = await get(boss, '/summary');
    expect(body.priceChanges).toMatchObject({ total: 3, ours: 1 });
    expect(body.priceChanges.items[0]).toEqual({
      offerId: offer.id, offerTitle: 'Panel de otra tienda', competitor: null, product: { id: product!.id, name: 'Panel nuestro' },
      before: { amount: '130.0000', currency: 'USD' }, after: { amount: '125.0000', currency: 'USD' }, changePct: -3.8, date: daysAgo(1).toISOString().slice(0, 10),
    });
    expect(body.channels).toMatchObject({ broken: 1, degraded: 0, items: [{ id: channel.id, name: 'Tienda rota', health: 'ROTO', lastRun: { id: run.id, reason: 'El sitio bloquea la lectura' } }] });
    const attention = Object.fromEntries(body.attention.map((x: { key: string; count: number }) => [x.key, x.count]));
    expect(attention).toMatchObject({ broken_channels: 1, pending_recipes: 1, pending_matches: 1 });
  });

  it('las listas a las que lleva se filtran por lo mismo que cuenta, sin salir de la empresa', async () => {
    const channel = await createChannel(owner, a, { name: 'Con receta' });
    await createChannel(owner, a, { name: 'Sin receta' });
    await owner.strategy.create({ data: { tenantId: a, channelId: channel.id, version: 1, json: {}, status: 'PROPUESTA', createdBy: 'AGENTE' } });
    const run = await createRun(owner, channel, { endedAt: new Date() });
    const { offer } = await changed(channel.id, run.id);
    await changed(channel.id, run.id, { from: '10', to: '10' });
    expect((await get(boss, '/offers?changedDays=7')).items.map((o: { id: string }) => o.id)).toEqual([offer.id]);
    expect((await get(boss, '/offers')).total).toBe(2);
    expect((await get(stranger, '/offers?changedDays=7')).total).toBe(0);
    await as(boss).get('/offers?changedDays=0').expect(422);
    const pending = (await get(boss, '/channels')).filter((c: { recipePending: boolean }) => c.recipePending);
    expect(pending.map((c: { name: string }) => c.name)).toEqual(['Con receta']);
  });

  it('sin permiso no sale el dato, ni contado; y nada de otra empresa', async () => {
    const channel = await createChannel(owner, a, { health: 'ROTO', status: 'CON_ERROR' });
    const run = await createRun(owner, channel, { endedAt: new Date() });
    await changed(channel.id, run.id, { ours: true });
    await db.run(a, (tx) => priceNotices(tx, a, run.id));
    expect(await get(plain, '/summary')).toMatchObject({ priceChanges: null, channels: null, attention: [] });
    expect(await get(plain, '/notifications')).toEqual([]);
    expect(await get(plain, '/notifications/unread-count')).toEqual({ unread: 0 });
    expect(await get(stranger, '/summary')).toMatchObject({ priceChanges: { total: 0, items: [] }, channels: { broken: 0, items: [] }, attention: [] });
    expect(await get(stranger, '/notifications')).toEqual([]);
    const [notice] = await get(boss, '/notifications');
    await as(plain).post(`/notifications/${notice.id}/read`).expect(404);
  });

  it('avisa del precio de un producto nuestro; las ofertas sin emparejar, no', async () => {
    const channel = await createChannel(owner, a);
    const run = await createRun(owner, channel, { endedAt: new Date() });
    const { product } = await changed(channel.id, run.id, { ours: true });
    await changed(channel.id, run.id);
    await changed(channel.id, run.id, { ours: true, status: 'PENDIENTE' });
    await db.run(a, (tx) => priceNotices(tx, a, run.id));
    const notices = await get(boss, '/notifications');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      kind: 'PRICE_CHANGED', title: 'Cambió el precio de «Panel nuestro» en la competencia', body: 'Panel de otra tienda: de 130 USD a 125 USD (-3.8 %)',
      link: `/products/${product!.id}`, count: 1,
    });
  });

  it('una lectura con muchos cambios no llena la pantalla de avisos', async () => {
    const channel = await createChannel(owner, a);
    const run = await createRun(owner, channel, { endedAt: new Date() });
    for (let i = 0; i < MAX_PRICE_NOTICES + 2; i++) await changed(channel.id, run.id, { ours: true });
    await db.run(a, (tx) => priceNotices(tx, a, run.id));
    const notices: { title: string }[] = await get(boss, '/notifications');
    expect(notices).toHaveLength(MAX_PRICE_NOTICES + 1);
    expect(notices.some((n) => n.title === 'Cambió el precio de 2 productos más en la competencia')).toBe(true);
  });

  it('lo repetido se agrupa, también a la vez; leído, la siguiente vez es nuevo', async () => {
    const raise = (title: string) => db.run(a, (tx) => raiseNotice(tx, { tenantId: a, userId: null }, { kind: 'CHANNEL_BROKEN', title, groupKey: 'channel-broken:x' }));
    await Promise.all([raise('uno'), raise('uno'), raise('uno')]);
    await owner.notification.create({ data: { tenantId: a, kind: 'CHANNEL_BROKEN', title: 'otro' } });
    await raise('último');
    const [first, ...rest] = await get(boss, '/notifications');
    expect(first).toMatchObject({ title: 'último', count: 4, readAt: null });
    expect(rest.map((n: { title: string }) => n.title)).toEqual(['otro']);
    await as(boss).post(`/notifications/${first.id}/read`).expect(201);
    await raise('otra vez');
    expect((await get(boss, '/notifications'))[0]).toMatchObject({ title: 'otra vez', count: 1, readAt: null });
    expect(await get(boss, '/notifications')).toHaveLength(3);
  });

  it('la receta por aprobar avisa una vez por canal', async () => {
    const channel = await createChannel(owner, a, { name: 'Tienda nueva' });
    const recipe = await owner.strategy.create({ data: { tenantId: a, channelId: channel.id, version: 2, json: {}, status: 'PROPUESTA', createdBy: 'AGENTE' } });
    for (let i = 0; i < 2; i++) await db.run(a, (tx) => recipeNotice(tx, a, { id: recipe.id, channelId: channel.id, channelName: channel.name, found: 8 }));
    expect(await get(boss, '/notifications')).toMatchObject([{ kind: 'RECIPE_PENDING', title: 'Hay una receta por aprobar para «Tienda nueva»', count: 2, entityId: recipe.id }]);
  });

  it('el asistente lee el resumen y los avisos de su persona, y no los marca como leídos', async () => {
    const channel = await createChannel(owner, a, { health: 'ROTO', status: 'CON_ERROR' });
    await db.run(a, (tx) => raiseNotice(tx, { tenantId: a, userId: null }, { kind: 'CHANNEL_BROKEN', title: 'Rota', groupKey: `channel-broken:${channel.id}` }));
    const { headers } = await agentSession(owner, { id: bossId }, a, { scope: 'summary' });
    const http = request(app.getHttpServer());
    expect((await http.get('/summary').set(headers).expect(200)).body.channels.broken).toBe(1);
    const [notice] = (await http.get('/notifications').set(headers).expect(200)).body;
    expect(notice.title).toBe('Rota');
    await http.post(`/notifications/${notice.id}/read`).set(headers).expect(403);
  });
});
