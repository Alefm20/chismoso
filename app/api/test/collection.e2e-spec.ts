// Lectura diaria de punta a punta: sitios locales, el proceso hijo de verdad, la API y
// el trabajador conectados como chismoso_api, y Postgres real.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { ABSENT_DAYS_LIMIT } from '../src/modules/collection/channel-health.js';
import { PersistItems } from '../src/modules/collection/persist-items.js';
import { RecipeProcessError, RecipeReader } from '../src/modules/collection/recipe-process.js';
import { RunWorker } from '../src/modules/collection/run.worker.js';
import { WorkerModule } from '../src/worker.module.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { localSites, type Product, siteRecipe, testProcess } from './helpers/collection-site.js';
import { ensurePgBoss } from './helpers/pgboss.js';
import { routeAccess } from './helpers/route-access.js';

type Json = Record<string, any>;
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
/** Mediodía en Cuba. */
const noon = (n: number) => new Date(`${day(n)}T17:00:00.000Z`);
const products = (...ids: string[]): Product[] => ids.map((sku) => ({ sku, price: '100 USD', stock: 'En stock' }));
const PHONE = '+53 5300 0246';

describe('Recogida diaria (e2e)', () => {
  let app: INestApplication<App>;
  let modules: TestingModule[];
  let worker: RunWorker;
  let twin: RunWorker;
  let owner: PrismaClient;
  let site: Awaited<ReturnType<typeof localSites>>;
  let a: string;
  let b: string;
  let personA: string;
  let cookieA: string;
  let cookieB: string;
  let readerA: string;
  const emails: string[] = [];
  const logged: string[] = [];
  const principals: string[] = [];

  const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, cookie = cookieA) => webClient(app)[method](path).set('Cookie', cookie);
  const get = async (path: string, cookie = cookieA) => (await call('get', path, cookie).expect(200)).body as Json;
  const stop = (tenantId: string, killSwitch: boolean) =>
    owner.systemSettings.upsert({ where: { tenantId }, create: { tenantId, autonomyPolicies: {}, budgets: {}, killSwitch }, update: { killSwitch, killSwitchAt: killSwitch ? new Date() : null } });

  /** Canal con receta aprobada y su tienda local. */
  async function channel(list: Product[], over: { tenantId?: string; host?: string; recipe?: object; json?: object; strategy?: object; channel?: object } = {}) {
    const tenantId = over.tenantId ?? a;
    const host = over.host ?? `${randomUUID().slice(0, 8)}.example`;
    if (!site.sites.has(host)) site.sites.set(host, { products: list });
    const c = await owner.sourceChannel.create({
      data: { tenantId, name: `Tienda ${host}`, baseUrl: `https://${host}`, scopeKey: randomUUID(), type: 'COMPETIDOR', status: 'ACTIVO', dailyHour: 6, ...over.channel },
    });
    await owner.strategy.create({
      data: { tenantId, channelId: c.id, version: 1, json: over.json ?? siteRecipe(host, over.recipe), createdBy: 'AGENTE', status: 'APROBADA', isActive: true, approvedBy: personA, approvedAt: new Date(), ...over.strategy } as never,
    });
    return { ...c, host, shop: site.sites.get(host)! };
  }
  const readOn = async (n: number, w = worker) => {
    w.clock = () => noon(n);
    await w.tick();
    await w.drain();
  };
  const runs = (channelId: string) => owner.scrapeRun.findMany({ where: { channelId }, orderBy: { startedAt: 'asc' } });
  const offers = (channelId: string) => owner.offer.findMany({ where: { channelId }, orderBy: { externalId: 'asc' } });
  const offer = (channelId: string, externalId: string) => owner.offer.findFirstOrThrow({ where: { channelId, externalId } });
  const history = (channelId: string) => owner.offerPriceHistory.findMany({ where: { offer: { channelId } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
  const notices = (channelId: string) => owner.notification.findMany({ where: { kind: 'CHANNEL_BROKEN', entityId: channelId } });
  const fresh = (id: string) => owner.sourceChannel.findUniqueOrThrow({ where: { id } });
  const task = (runId: string) => owner.backgroundTask.findFirstOrThrow({ where: { idempotencyKey: `collection:${runId}` } });
  const held = (host: string, n = 1) => vi.waitFor(() => expect(site.held.get(host)?.length ?? 0).toBeGreaterThanOrEqual(n), 40_000);
  const childCount = () =>
    execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').filter((l) => l.includes(`collection-child.ts ${site.port}`)).length;

  beforeAll(async () => {
    for (const level of ['error', 'warn', 'log'] as const) vi.spyOn(Logger.prototype, level).mockImplementation((m: unknown) => void logged.push(String(m)));
    site = await localSites();
    app = await bootApi();
    ensurePgBoss();
    const boot = () => Test.createTestingModule({ imports: [WorkerModule] }).overrideProvider(RecipeReader).useValue(testProcess(site.port)).compile();
    modules = [await boot(), await boot()];
    [worker, twin] = modules.map((m) => m.get(RunWorker, { strict: false }));
    worker.watchMs = twin.watchMs = 200;
    owner = await createOwnerPrisma();
    principals.push(...(await owner.tenant.findMany({ select: { id: true } })).map((t) => t.id));
  });

  beforeEach(async () => {
    logged.length = 0;
    site.sites.clear();
    site.held.clear();
    site.calls.length = 0;
    a = (await createTenant(owner, 'RecogeA')).id;
    b = (await createTenant(owner, 'RecogeB')).id;
    const dueno = await templateRoleId(owner, 'dueno');
    const people = [await createMember(owner, a, dueno), await createMember(owner, b, dueno), await createMember(owner, a, await templateRoleId(owner, 'solo-lectura'))];
    emails.push(...people.map((p) => p.email));
    personA = people[0].id;
    [cookieA, cookieB, readerA] = await Promise.all(people.map((p) => sessionCookie(p.id)));
  }, 60_000);

  afterEach(async () => {
    for (const s of site.sites.values()) s.hold = false;
    for (const list of site.held.values()) for (const res of list) res.destroy();
    await Promise.all([worker.drain(), twin.drain()]);
    await cleanupTenants([a, b], emails.splice(0));
  }, 60_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const m of modules ?? []) await m.close();
    await app?.close();
    await owner?.$disconnect();
    site?.close();
  });

  it('primera carga; la segunda sin cambios no añade historial; un cambio añade una línea', async () => {
    const c = await channel(products('A', 'B'));
    await readOn(1);
    expect(await runs(c.id)).toMatchObject([{ status: 'COMPLETADA', itemsExtracted: 2, itemsWithoutPrice: 0, pagesVisited: 1, scheduledFor: new Date(`${day(1)}T00:00:00Z`) }]);
    expect((await offers(c.id)).map((o) => [o.externalId, o.currentPrice?.toFixed(2), o.available])).toEqual([['A', '100.00', true], ['B', '100.00', true]]);
    expect(await history(c.id)).toHaveLength(2);
    expect(await fresh(c.id)).toMatchObject({ health: 'OK', status: 'ACTIVO' });

    await readOn(2);
    expect(await history(c.id)).toHaveLength(2);
    expect((await offer(c.id, 'A')).lastSeenAt.toISOString().slice(0, 10)).toBe(day(2));

    c.shop.products[0].price = '120 USD';
    await readOn(3);
    const lines = await history(c.id);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toMatchObject({ runId: (await runs(c.id))[2].id });
    expect(lines[2].amount.toFixed(2)).toBe('120.00');
    // El bruto solo guarda lo que cambió: dos altas y un precio.
    expect(await owner.rawItem.count({ where: { run: { channelId: c.id } } })).toBe(3);
    const events = await owner.auditEvent.findMany({ where: { tenantId: a, action: 'collection.finished' } });
    expect(events).toHaveLength(3);
    expect(childCount()).toBe(0);
  }, 120_000);

  it('dos trabajadores a la vez no hacen dos lecturas del mismo canal y día', async () => {
    const c = await channel(products('A'));
    await Promise.all([readOn(1), readOn(1, twin), readOn(1)]);
    await readOn(1, twin);
    expect(await runs(c.id)).toHaveLength(1);
    expect(site.pages(c.host)).toBe(1);
  }, 120_000);

  it('cada canal a su hora de Cuba', async () => {
    const c = await channel(products('A'), { channel: { dailyHour: 9 } });
    worker.clock = () => new Date(`${day(1)}T13:59:00Z`);
    await worker.tick();
    await worker.drain();
    expect(await runs(c.id)).toHaveLength(0);
    worker.clock = () => new Date(`${day(1)}T14:00:00Z`);
    await worker.tick();
    await worker.drain();
    expect(await runs(c.id)).toHaveLength(1);
  }, 60_000);

  it('solo lee con una receta aprobada y activa, en un canal que pueda leerse', async () => {
    const list = [
      await channel(products('A'), { strategy: { status: 'PROPUESTA', isActive: false, approvedBy: null, approvedAt: null } }),
      await channel(products('A'), { strategy: { isActive: false } }),
      await channel(products('A'), { strategy: { archivedAt: new Date() } }),
      await channel(products('A'), { channel: { status: 'PAUSADO' } }),
      await channel(products('A'), { channel: { status: 'BORRADOR' } }),
      await channel(products('A'), { channel: { type: 'MANUAL' } }),
      await channel(products('A'), { channel: { archivedAt: new Date() } }),
      await channel(products('A'), { channel: { dailyHour: null } }),
    ];
    await readOn(1);
    expect(await owner.scrapeRun.count({ where: { tenantId: a } })).toBe(0);
    expect(site.calls).toEqual([]);
    await call('post', `/channels/${list[0].id}/runs`).expect(409);
    await call('post', `/channels/${list[3].id}/runs`).expect(409);
  }, 60_000);

  it('una receta de otro sitio, vetada o estropeada no visita nada y lo dice', async () => {
    const other = await channel(products('A'), { json: siteRecipe('ajena.example') });
    const denied = await channel(products('A'), { host: 'www.facebook.com' });
    const broken = await channel(products('A'), { json: { version: 1, script: 'x' } });
    await readOn(1);
    const code = async (id: string) => ((await runs(id))[0].errors as Json[])[0].code;
    expect([await code(other.id), await code(denied.id), await code(broken.id)]).toEqual(['WRONG_SITE', 'DENIED_SITE', 'RECIPE_INVALID']);
    expect(site.calls).toEqual([]);
    expect(await notices(other.id)).toHaveLength(1);
  }, 60_000);

  it('una oferta deja de estar disponible tras tres lecturas correctas sin verla, y vuelve al verla', async () => {
    expect(ABSENT_DAYS_LIMIT).toBe(3);
    const c = await channel(products('A', 'B', 'C', 'D'));
    await readOn(1);
    const gone = c.shop.products.pop()!;
    await readOn(2);
    await readOn(3);
    // Dos lecturas el mismo día cuentan una.
    await call('post', `/channels/${c.id}/runs`).expect(201);
    await readOn(3);
    expect(await offer(c.id, 'D')).toMatchObject({ available: true, absentDays: 2 });
    await readOn(4);
    expect(await offer(c.id, 'D')).toMatchObject({ available: false, absentDays: 3 });
    expect(await offer(c.id, 'A')).toMatchObject({ available: true, absentDays: 0 });
    c.shop.products.push(gone);
    await readOn(5);
    expect(await offer(c.id, 'D')).toMatchObject({ available: true, absentDays: 0, lastAbsentOn: null });
    expect(await history(c.id)).toHaveLength(4);
  }, 180_000);

  it('un sitio caído, bloqueado o cortado no agota nada', async () => {
    const c = await channel(products('A', 'B', 'C'));
    await readOn(1);
    c.shop.status = 503;
    for (const n of [2, 3, 4]) await readOn(n);
    c.shop.status = 403;
    await readOn(5);
    c.shop.status = undefined;
    c.shop.products = products('A');
    c.shop.products[0].path = 'https://otra.example/p';
    await readOn(6);
    const later = (await runs(c.id)).slice(1);
    expect(later.map((r) => r.status)).toEqual(['FALLIDA', 'FALLIDA', 'FALLIDA', 'FALLIDA', 'COMPLETADA']);
    expect(later.map((r) => (r.stats as Json).absences.counted)).toEqual(Array(5).fill(false));
    expect((await offers(c.id)).map((o) => [o.available, o.absentDays])).toEqual(Array(3).fill([true, 0]));
    // Un solo aviso al pasar a ROTO, aunque siga roto.
    expect(await notices(c.id)).toHaveLength(1);
    expect(await fresh(c.id)).toMatchObject({ health: 'ROTO', status: 'CON_ERROR' });
    c.shop.products = products('A', 'B', 'C');
    await readOn(7);
    expect(await fresh(c.id)).toMatchObject({ health: 'OK', status: 'ACTIVO' });
  }, 180_000);

  it('un producto que está pero no se pudo leer no cuenta como ausente', async () => {
    const c = await channel(products('A', 'B', 'C', 'D', 'E'));
    await readOn(1);
    // El sku deja de valer: el motor lo descarta y lo dice en `skipped` con su dirección.
    c.shop.products[4] = { sku: 'N/A', path: '/p/E', price: '100 USD' };
    await readOn(2);
    expect((await runs(c.id))[1].stats).toMatchObject({ complete: true, absences: { counted: true, absent: 0 } });
    expect(await offer(c.id, 'E')).toMatchObject({ absentDays: 0 });
  }, 60_000);

  it('si faltan muchos productos de golpe no cuenta ausencias', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `P${i}`);
    const c = await channel(products(...ids));
    await readOn(1);
    c.shop.products = products(...ids.slice(0, 12));
    await readOn(2);
    expect((await runs(c.id))[1]).toMatchObject({ status: 'COMPLETADA', stats: { absences: { counted: false, reason: 'FEWER_ITEMS' } } });
    expect(await owner.offer.count({ where: { channelId: c.id, absentDays: { gt: 0 } } })).toBe(0);
  }, 60_000);

  it('la página dice agotado: no disponible en la misma lectura', async () => {
    const c = await channel(products('A'));
    c.shop.products[0].stock = 'Agotado';
    await readOn(1);
    expect(await offer(c.id, 'A')).toMatchObject({ available: false });
  }, 60_000);

  it('cambiar de identificador no crea otra oferta', async () => {
    const c = await channel([{ path: '/p/toner', title: 'Tóner', price: '10 USD' }]);
    await readOn(1);
    c.shop.products[0].sku = 'T-1';
    await readOn(2);
    c.shop.products[0].path = '/nueva/toner';
    await readOn(3);
    delete c.shop.products[0].sku;
    await readOn(4);
    c.shop.products[0].path = '/p/toner';
    await readOn(5);
    const list = await offers(c.id);
    expect(list).toHaveLength(1);
    expect(list[0].seenUrls.sort()).toEqual([`https://${c.host}/nueva/toner`, `https://${c.host}/p/toner`]);
    expect(await history(c.id)).toHaveLength(1);
  }, 120_000);

  it('una dirección compartida por varios productos no los junta', async () => {
    const c = await channel([{ sku: 'X', path: '/p/x', price: '1 USD' }, { sku: 'Y', path: '/p/x', price: '2 USD' }]);
    await readOn(1);
    c.shop.products.push({ sku: 'Z', path: '/p/x', price: '3 USD' });
    await readOn(2);
    expect((await offers(c.id)).map((o) => [o.externalId, o.currentPrice?.toFixed(0)])).toEqual([['X', '1'], ['Y', '2'], ['Z', '3']]);
  }, 60_000);

  it('otro producto en la dirección que dejó uno que sigue en la web no se queda con su oferta', async () => {
    const c = await channel([{ sku: 'A', path: '/p/x', price: '100 USD' }]);
    await readOn(1);
    const { id } = await offer(c.id, 'A');
    c.shop.products = [{ sku: 'N', path: '/p/x', price: '7 USD' }, { sku: 'A', path: '/p/nueva', price: '100 USD' }];
    await readOn(2);
    expect((await offers(c.id)).map((o) => [o.externalId, o.currentPrice?.toFixed(0)])).toEqual([['A', '100'], ['N', '7']]);
    expect((await offer(c.id, 'A')).id).toBe(id);
    expect(await history(c.id)).toHaveLength(2);
  }, 60_000);

  it('una dirección que hoy comparten varios no dice cuál de ellos era la oferta anterior', async () => {
    const c = await channel([{ sku: 'X', path: '/p/x', price: '1 USD' }]);
    await readOn(1);
    c.shop.products = [{ sku: 'Y', path: '/p/x', price: '2 USD' }, { sku: 'Z', path: '/p/x', price: '3 USD' }];
    await readOn(2);
    expect((await offers(c.id)).map((o) => [o.externalId, o.currentPrice?.toFixed(0)])).toEqual([['X', '1'], ['Y', '2'], ['Z', '3']]);
  }, 60_000);

  it('sin precio: conserva el último, no sube lastSeenAt y degrada el canal', async () => {
    const c = await channel(products('A', 'B'));
    await readOn(1);
    c.shop.products[0].price = 'Consultar';
    await readOn(2);
    const o = await offer(c.id, 'A');
    expect([o.currentPrice?.toFixed(0), o.lastSeenAt.toISOString().slice(0, 10), o.absentDays]).toEqual(['100', day(1), 0]);
    expect(await fresh(c.id)).toMatchObject({ health: 'DEGRADADO', status: 'ACTIVO' });
    expect((await runs(c.id))[1]).toMatchObject({ itemsWithoutPrice: 1 });
    expect(await notices(c.id)).toHaveLength(0);
  }, 60_000);

  it('un precio de reclamo en una web de compraventa: la oferta se ve, pero su precio y su historial no cambian', async () => {
    const c = await channel(products('A', 'B'), { channel: { type: 'COMPRAVENTA' } });
    await readOn(1);
    c.shop.products[0].price = '1 USD';
    await readOn(2);
    // Como sin precio: lastSeenAt sigue fechando el último precio bueno.
    const o = await offer(c.id, 'A');
    expect([o.currentPrice?.toFixed(0), o.lastSeenAt.toISOString().slice(0, 10), o.absentDays, o.available]).toEqual(['100', day(1), 0, true]);
    expect(await history(c.id)).toHaveLength(2);
    expect((await runs(c.id))[1]).toMatchObject({ status: 'COMPLETADA', itemsWithoutPrice: 0 });
    expect(await fresh(c.id)).toMatchObject({ health: 'OK' });

    // En la web de una tienda, 1 USD es un precio.
    const shop = await channel(products('A'));
    shop.shop.products[0].price = '1 USD';
    await readOn(2);
    expect((await offer(shop.id, 'A')).currentPrice?.toFixed(0)).toBe('1');
  }, 60_000);

  it('teléfonos y enlaces de contacto no se guardan, ni en el bruto ni en los errores', async () => {
    const c = await channel([
      { sku: PHONE, path: '/p/uno', title: `Tóner, llama al ${PHONE}`, price: '10 USD', seller: `Pepe ${PHONE}` },
      { path: '/p/+5353000246', title: 'Tinta \u0000 5300-0246', price: 'llamar 53000246' },
    ]);
    c.shop.products.push({ path: `https://wa.me/5353000246`, title: 'Otro', price: '5 USD' });
    await readOn(1);
    expect(await offers(c.id)).toHaveLength(2);
    const dump = JSON.stringify([
      await offers(c.id), await owner.rawItem.findMany({ where: { tenantId: a } }), await runs(c.id), await owner.auditEvent.findMany({ where: { tenantId: a } }),
      await get(`/runs?channel=${c.id}`), await get(`/runs/${(await runs(c.id))[0].id}`), logged,
    ]);
    expect(dump).toContain('[teléfono]');
    expect(dump.replace(/[\s-]/g, '')).not.toMatch(/53000246|Pepe/);
  }, 60_000);

  it('un bloqueo se dice y no se insiste el mismo día en ese sitio', async () => {
    const c = await channel(products('A'));
    const same = await channel(products('A'), { host: c.host, channel: { dailyHour: 14 } });
    c.shop.status = 403;
    await readOn(1);
    expect(((await runs(c.id))[0].errors as Json[])[0]).toMatchObject({ code: 'BLOCKED', status: 403 });
    const visits = site.pages(c.host);
    worker.clock = twin.clock = () => new Date(`${day(1)}T20:00:00Z`);
    await worker.tick();
    await worker.drain();
    expect(((await runs(same.id))[0].errors as Json[])[0].code).toBe('BLOCKED_TODAY');
    expect(site.pages(c.host)).toBe(visits);
    c.shop.status = undefined;
    await readOn(2);
    expect((await runs(c.id))[1].status).toBe('COMPLETADA');
  }, 60_000);

  it('robots.txt detiene la lectura sin visitar la tienda', async () => {
    const c = await channel(products('A'));
    c.shop.robots = 'User-agent: *\nDisallow: /';
    await readOn(1);
    expect((await runs(c.id))[0]).toMatchObject({ status: 'FALLIDA', errors: [{ code: 'ROBOTS' }] });
    expect(site.pages(c.host)).toBe(0);
  }, 60_000);

  it('un canal a la vez por sitio, aunque sean de empresas distintas; un sitio lento no frena a otra empresa', async () => {
    const slow = await channel(products('A'));
    const same = await channel(products('A'), { tenantId: b, host: slow.host });
    const quick = await channel(products('A'), { tenantId: b });
    slow.shop.hold = true;
    worker.clock = twin.clock = () => noon(1);
    await Promise.all([worker.tick(), twin.tick()]);
    await vi.waitFor(async () => expect((await runs(quick.id))[0]?.status).toBe('COMPLETADA'), 40_000);
    await held(slow.host);
    await worker.tick();
    await twin.tick();
    expect(site.held.get(slow.host)).toHaveLength(1);
    slow.shop.hold = false;
    for (const res of site.held.get(slow.host)!) res.end();
    await Promise.all([worker.drain(), twin.drain()]);
    await readOn(1);
    expect([...(await runs(slow.id)), ...(await runs(same.id))]).toHaveLength(2);
  }, 90_000);

  it('una ejecución a medias tras una caída se retoma sin duplicar', async () => {
    const c = await channel(products('A', 'B'));
    c.shop.hold = true;
    worker.clock = twin.clock = () => noon(1);
    await worker.tick();
    await held(c.host);
    const [run] = await runs(c.id);
    // Con latido reciente es de otro: no se toca.
    await twin.tick();
    expect(await task(run.id)).toMatchObject({ status: 'RUNNING', attempts: 1 });
    // El proceso «muere»: deja de latir.
    worker.watchMs = 1e8;
    await vi.waitFor(async () => {
      await owner.$executeRaw`UPDATE background_task SET "updatedAt" = now() - interval '10 minutes' WHERE "idempotencyKey" = ${`collection:${run.id}`}`;
      c.shop.hold = false;
      await twin.tick();
      expect((await task(run.id)).attempts).toBe(2);
    }, 40_000);
    await twin.drain();
    // El primero vuelve tarde: su lectura ya no puede escribir.
    for (const res of site.held.get(c.host)!) res.end(`<title>x</title><div class="card" data-id="Z"><a href="/z">Z</a><b>1 USD</b></div>`);
    await worker.drain();
    worker.watchMs = 200;
    expect(await runs(c.id)).toMatchObject([{ id: run.id, status: 'COMPLETADA' }]);
    expect((await offers(c.id)).map((o) => o.externalId)).toEqual(['A', 'B']);
    expect(await history(c.id)).toHaveLength(2);
  }, 120_000);

  it('el trabajador que perdió la lectura no escribe mientras otro la está haciendo', async () => {
    const c = await channel(products('A'));
    c.shop.hold = true;
    worker.clock = twin.clock = () => noon(1);
    // Sin latido, como un proceso congelado: no se entera de que la perdió.
    worker.watchMs = 1e8;
    try {
      await worker.tick();
      await held(c.host);
      const [run] = await runs(c.id);
      await owner.$executeRaw`UPDATE background_task SET "updatedAt" = now() - interval '10 minutes' WHERE "idempotencyKey" = ${`collection:${run.id}`}`;
      await twin.tick();
      await held(c.host, 2);
      const [late, current] = site.held.get(c.host)!;
      late.writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title><div class="card" data-id="Z"><a href="/z">Z</a><b>1 USD</b></div>');
      await worker.drain();
      expect(await offers(c.id)).toHaveLength(0);
      expect(await runs(c.id)).toMatchObject([{ id: run.id, status: 'EN_CURSO' }]);
      expect(await task(run.id)).toMatchObject({ status: 'RUNNING', attempts: 2 });
      current.writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title><div class="card" data-id="A"><a href="/p/A">A</a><b>100 USD</b></div>');
      await twin.drain();
      expect(await runs(c.id)).toMatchObject([{ id: run.id, status: 'COMPLETADA' }]);
      expect((await offers(c.id)).map((o) => o.externalId)).toEqual(['A']);
    } finally {
      worker.watchMs = 200;
    }
  }, 120_000);

  it('una ejecución perdida de otro día se cierra y la de hoy se hace', async () => {
    const c = await channel(products('A'));
    const old = await owner.scrapeRun.create({ data: { tenantId: a, channelId: c.id, startedAt: noon(1), scheduledFor: new Date(`${day(1)}T00:00:00Z`) } });
    await owner.backgroundTask.create({ data: { tenantId: a, type: 'collection', idempotencyKey: `collection:${old.id}`, executor: 'SYSTEM', status: 'RUNNING', attempts: 1 } });
    await owner.$executeRaw`UPDATE background_task SET "updatedAt" = now() - interval '1 day' WHERE "idempotencyKey" = ${`collection:${old.id}`}`;
    await readOn(2);
    expect(await runs(c.id)).toMatchObject([{ status: 'FALLIDA', errors: [{ code: 'INTERRUPTED' }] }, { status: 'COMPLETADA' }]);
  }, 60_000);

  it('parada de emergencia: no empieza nada y corta lo que está leyendo', async () => {
    const c = await channel(products('A'));
    await stop(a, true);
    await readOn(1);
    expect(await runs(c.id)).toHaveLength(0);
    await call('post', `/channels/${c.id}/runs`).expect(409);
    await stop(a, false);
    c.shop.hold = true;
    await worker.tick();
    await held(c.host);
    await stop(a, true);
    await worker.drain();
    expect(await runs(c.id)).toMatchObject([{ status: 'CANCELADA', errors: [{ code: 'KILL_SWITCH' }] }]);
    expect(childCount()).toBe(0);
    expect(await offers(c.id)).toHaveLength(0);
  }, 90_000);

  it('lanzar y cancelar desde la API; pausar corta la lectura', async () => {
    const c = await channel(products('A'), { channel: { dailyHour: null } });
    const run = (await call('post', `/channels/${c.id}/runs`).expect(201)).body as Json;
    expect(run).toMatchObject({ status: 'EN_CURSO', queued: true, requestedBy: personA, channel: { id: c.id } });
    expect((await call('post', `/channels/${c.id}/runs`).expect(409)).body.error.code).toBe('RUN_IN_PROGRESS');
    c.shop.hold = true;
    worker.clock = () => new Date();
    await worker.tick();
    await held(c.host);
    expect((await call('post', `/runs/${run.id}/cancel`).expect(201)).body).toMatchObject({ status: 'CANCELADA' });
    await worker.drain();
    expect(childCount()).toBe(0);
    await call('post', `/runs/${run.id}/cancel`).expect(409);
    expect(await task(run.id)).toMatchObject({ status: 'CANCELLED', userId: personA });

    // En espera también se cancela, y no se llega a leer.
    const queued = (await call('post', `/channels/${c.id}/runs`).expect(201)).body as Json;
    await call('post', `/runs/${queued.id}/cancel`).expect(201);
    const visits = site.pages(c.host);
    await worker.tick();
    await worker.drain();
    expect(site.pages(c.host)).toBe(visits);

    site.held.clear();
    const third = (await call('post', `/channels/${c.id}/runs`).expect(201)).body as Json;
    await worker.tick();
    await held(c.host);
    await call('patch', `/channels/${c.id}`).send({ status: 'PAUSADO' }).expect(200);
    await worker.drain();
    expect(await get(`/runs/${third.id}`)).toMatchObject({ status: 'CANCELADA', errors: [{ code: 'CHANNEL_CHANGED' }] });
    expect((await fresh(c.id)).status).toBe('PAUSADO');
  }, 120_000);

  it('pausar justo antes de que termine la lectura no reactiva el canal', async () => {
    const c = await channel(products('A'));
    c.shop.hold = true;
    worker.clock = () => noon(1);
    worker.watchMs = 1e8;
    try {
      await worker.tick();
      await held(c.host);
      await call('patch', `/channels/${c.id}`).send({ status: 'PAUSADO' }).expect(200);
      site.held.get(c.host)![0].writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title><div class="card" data-id="A"><a href="/p/A">A</a><b>100 USD</b></div>');
      await worker.drain();
    } finally {
      worker.watchMs = 200;
    }
    expect(await runs(c.id)).toMatchObject([{ status: 'COMPLETADA' }]);
    expect(await fresh(c.id)).toMatchObject({ status: 'PAUSADO', health: 'OK' });
  }, 60_000);

  it('archivar un canal corta su lectura y no guarda nada más; no se vuelve a leer hasta recuperarlo', async () => {
    const c = await channel(products('A'));
    await readOn(1);
    c.shop.products = products('A', 'B');
    c.shop.hold = true;
    worker.clock = () => noon(2);
    // Sin mirar si debe parar: es la base la que impide escribir.
    worker.watchMs = 1e8;
    try {
      await worker.tick();
      await held(c.host);
      await call('delete', `/channels/${c.id}`).expect(200);
      site.held.get(c.host)![0].writeHead(200, { 'content-type': 'text/html' }).end('<title>x</title><div class="card" data-id="B"><a href="/p/B">B</a><b>100 USD</b></div>');
      await worker.drain();
    } finally {
      worker.watchMs = 200;
    }
    const [, cut] = await runs(c.id);
    expect(cut).toMatchObject({ status: 'CANCELADA', errors: [{ code: 'CANCELLED' }] });
    expect(await task(cut.id)).toMatchObject({ status: 'CANCELLED' });
    expect((await offers(c.id)).map((o) => o.externalId)).toEqual(['A']);
    expect(await notices(c.id)).toEqual([]);

    c.shop.hold = false;
    await readOn(3);
    expect(await runs(c.id)).toHaveLength(2);
    await call('post', `/channels/${c.id}/runs`).expect(404);
    await call('patch', `/channels/${c.id}`).send({ dailyHour: 5 }).expect(404);
    expect(await get('/channels')).toEqual([]);

    await call('patch', `/channels/${c.id}`).send({ archived: false }).expect(200);
    await readOn(4);
    expect(await runs(c.id)).toHaveLength(3);
    expect((await offers(c.id)).map((o) => o.externalId)).toEqual(['A', 'B']);
  }, 120_000);

  it('una oferta archivada que sigue en la web ni vuelve, ni cambia, ni se duplica', async () => {
    const c = await channel(products('A', 'B'));
    await readOn(1);
    const { id } = await offer(c.id, 'A');
    await call('delete', `/offers/${id}`).expect(200);
    c.shop.products[0].price = '150 USD';
    await readOn(2);
    expect(await offers(c.id)).toHaveLength(2);
    const still = await offer(c.id, 'A');
    expect(still).toMatchObject({ id, absentDays: 0, available: true });
    expect(still.archivedAt).not.toBeNull();
    expect(still.currentPrice?.toFixed(2)).toBe('100.00');
    expect(await history(c.id)).toHaveLength(2);
    expect((await runs(c.id))[1]).toMatchObject({ status: 'COMPLETADA', itemsExtracted: 2 });

    // Recuperada, la siguiente lectura la pone al día.
    await call('patch', `/offers/${id}`).send({ archived: false }).expect(200);
    await readOn(3);
    expect((await offer(c.id, 'A')).currentPrice?.toFixed(2)).toBe('150.00');
    expect(await history(c.id)).toHaveLength(3);
  }, 120_000);

  it('al cerrar el trabajador, la lectura vuelve a la cola', async () => {
    const c = await channel(products('A'));
    c.shop.hold = true;
    const module = await Test.createTestingModule({ imports: [WorkerModule] }).overrideProvider(RecipeReader).useValue(testProcess(site.port)).compile();
    const third = module.get(RunWorker, { strict: false });
    third.clock = () => noon(1);
    await third.tick();
    await held(c.host);
    await module.close();
    expect(childCount()).toBe(0);
    c.shop.hold = false;
    const [run] = await runs(c.id);
    expect(await task(run.id)).toMatchObject({ status: 'QUEUED' });
    await readOn(1);
    expect(await runs(c.id)).toMatchObject([{ id: run.id, status: 'COMPLETADA' }]);
  }, 90_000);

  it('permisos de cada ruta y nada de otra empresa', async () => {
    const access = Object.fromEntries(routeAccess(app).filter((r) => /\/(channels|runs)(\/|$)/.test(r.route)).map((r) => [r.route, r.access]));
    expect(access).toEqual({
      'GET /channels': 'canales.ver', 'POST /channels': 'ofertas.editar', 'POST /channels/web': 'canales.gestionar', 'GET /channels/{id}/strategies': 'estrategias.ver', 'POST /channels/{id}/strategies': 'canales.gestionar', 'GET /channels/{id}': 'canales.ver', 'PATCH /channels/{id}': 'canales.gestionar', 'DELETE /channels/{id}': 'canales.gestionar',
      'POST /channels/{id}/runs': 'ejecuciones.lanzar', 'GET /runs': 'ejecuciones.ver', 'GET /runs/{id}': 'ejecuciones.ver', 'POST /runs/{id}/cancel': 'ejecuciones.lanzar',
    });
    const c = await channel(products('A'));
    await readOn(1);
    const [run] = await runs(c.id);
    const paths = [['get', `/channels/${c.id}`], ['patch', `/channels/${c.id}`], ['delete', `/channels/${c.id}`], ['post', `/channels/${c.id}/runs`], ['get', `/runs/${run.id}`], ['post', `/runs/${run.id}/cancel`]] as const;
    for (const [method, path] of paths) {
      await call(method, path, cookieB).send(method === 'patch' ? { dailyHour: 5 } : undefined).expect(404);
      if (method !== 'get') await call(method, path, readerA).send({ dailyHour: 5 }).expect(403);
    }
    expect(await get('/channels', cookieB)).toEqual([]);
    expect(await get('/runs', cookieB)).toMatchObject({ items: [], total: 0 });
    await call('get', '/runs/no-es-un-id').expect(404);
    // El plugin puede mirar, no lanzar.
    const { headers } = await agentSession(owner, { id: personA }, a, { scope: 'collection' });
    await request(app.getHttpServer()).get(`/channels/${c.id}`).set(headers).expect(200);
    await request(app.getHttpServer()).post(`/channels/${c.id}/runs`).set(headers).expect(403);
  }, 60_000);

  it('GET /channels y su ficha: próxima lectura, última, salud y receta', async () => {
    const c = await channel(products('A'));
    await readOn(1);
    const [row] = (await get('/channels')) as Json[];
    expect(row).toMatchObject({ id: c.id, baseUrl: `https://${c.host}`, health: 'OK', offerCount: 1, competitorId: null, dailyHour: 6, method: null, recipeVersion: 1, lastRun: { status: 'COMPLETADA', itemsExtracted: 1 } });
    expect(new Date(row.nextRunAt as string).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect((await get(`/channels/${c.id}`)).recipe).toMatchObject({ version: 1, json: { method: 'html' }, approvedBy: personA });

    const changed = (await call('patch', `/channels/${c.id}`).send({ status: 'PAUSADO', dailyHour: 8 }).expect(200)).body as Json;
    expect(changed).toMatchObject({ status: 'PAUSADO', dailyHour: 8, nextRunAt: null });
    await call('patch', `/channels/${c.id}`).send({ dailyHour: 24 }).expect(422);
    await call('patch', `/channels/${c.id}`).send({ status: 'ACTIVO' }).expect(200);
    const manual = (await call('post', '/channels').send({ name: 'A mano' }).expect(201)).body as Json;
    await call('patch', `/channels/${manual.id}`).send({ dailyHour: 5 }).expect(409);
  }, 60_000);

  it('la salud llega a la competencia', async () => {
    const competitor = await owner.competitor.create({ data: { tenantId: a, name: 'Competencia de prueba' } });
    const c = await channel(products('A'), { channel: { competitorId: competitor.id } });
    c.shop.products = [];
    await readOn(1);
    expect(await owner.competitor.findUniqueOrThrow({ where: { id: competitor.id } })).toMatchObject({ health: 'ROTO' });
    c.shop.products = products('A');
    await readOn(2);
    expect(await owner.competitor.findUniqueOrThrow({ where: { id: competitor.id } })).toMatchObject({ health: 'OK' });
    expect((await offers(c.id))[0]).toMatchObject({ competitorId: competitor.id });
  }, 60_000);

  it('un proceso que se cuelga o muere rompe solo su canal; un fallo al guardar se reintenta tres veces', async () => {
    const hung = await channel(products('A'));
    const fine = await channel(products('A'), { tenantId: b });
    const reader = modules[0].get(RecipeReader, { strict: false });
    const real = reader.read.bind(reader);
    const read = vi.spyOn(reader, 'read').mockImplementation((recipe, signal) =>
      recipe.entryUrls[0].includes(hung.host) ? Promise.reject(new RecipeProcessError('TIMEOUT')) : real(recipe, signal));
    await readOn(1);
    read.mockRestore();
    expect(await runs(hung.id)).toMatchObject([{ status: 'FALLIDA', errors: [{ code: 'TIMEOUT' }] }]);
    expect(await notices(hung.id)).toHaveLength(1);
    expect(await runs(fine.id)).toMatchObject([{ status: 'COMPLETADA' }]);

    const save = vi.spyOn(modules[0].get(PersistItems, { strict: false }), 'save').mockRejectedValue(new Error(`dato ${PHONE}`));
    await readOn(2);
    save.mockRestore();
    const [, failed] = await runs(fine.id);
    expect(failed).toMatchObject({ status: 'FALLIDA', errors: [{ code: 'INTERNAL' }] });
    expect(await task(failed.id)).toMatchObject({ status: 'FAILED', attempts: 3 });
    // El fallo es nuestro: la salud del canal no cambia, pero se avisa.
    expect((await fresh(fine.id)).health).toBe('OK');
    expect(await owner.notification.count({ where: { tenantId: b, kind: 'RUN_FAILED' } })).toBe(1);
    expect(logged.join()).not.toContain('0246');
  }, 90_000);

  it('ni el registro ni las respuestas llevan HTML o direcciones internas', async () => {
    const c = await channel(products('A'));
    c.shop.body = '<title>x</title><div class="card" data-id="A"><a href="http://10.0.0.7/admin">secreto-html</a><b>1 USD</b></div>';
    await readOn(1);
    const [run] = await runs(c.id);
    const text = JSON.stringify([run, await get(`/runs/${run.id}`), await get('/channels'), logged]);
    expect(text).not.toMatch(/10\.0\.0\.7|127\.0\.0\.1|secreto-html|<div|localhost/);
  }, 60_000);

  it('2.000 productos se guardan por lotes', async () => {
    const ids = Array.from({ length: 2000 }, (_, i) => `P${i}`);
    const c = await channel(products(...ids));
    await readOn(1);
    expect((await runs(c.id))[0]).toMatchObject({ status: 'COMPLETADA', itemsExtracted: 2000 });
    await readOn(2);
    expect(await history(c.id)).toHaveLength(2000);
  }, 240_000);
});
