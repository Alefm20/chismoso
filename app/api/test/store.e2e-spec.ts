// Tienda: lectura diaria, foto por día, unión y rutas. TioDomin simulado por HTTP
// y Postgres real, con la API y el trabajador conectados como chismoso_api.
import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { STORE_GATEWAY, STORE_SETTINGS, type StoreSettings } from '../src/modules/store/store.settings.js';
import type { StoreCatalogReading, StoreGateway, StoreItem } from '../src/modules/store/store.gateway.js';
import { StoreSyncWorker } from '../src/modules/store/store-sync.worker.js';
import { createTioDominClient } from '../src/modules/store/tiodomin.client.js';
import { createTioDominGateway } from '../src/modules/store/tiodomin.gateway.js';
import { WorkerModule } from '../src/worker.module.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma, createPg } from './db/helpers.js';
import * as sample from './fixtures/tiodomin.samples.js';
import { until } from './helpers/sse.js';
import { fakeStore, type Handler, PASSWORD, reply, USER } from './helpers/tiodomin-server.js';

type Json = Record<string, any>;

/** Producto ya leído por el conector, para los casos en los que solo importa qué se guarda. */
const item = (id: number, extra: Partial<StoreItem> = {}): StoreItem => ({
  externalId: `product:${id}`,
  kind: 'product',
  slug: `producto-${id}`,
  sku: `P-${id}`,
  name: `Producto ${id}`,
  brand: 'Marca Uno',
  categories: ['Paneles'],
  currency: 'USD',
  regularPrice: '150',
  salePrice: '120.5',
  priceRange: null,
  hasVariants: false,
  available: true,
  stock: '7',
  sold: '40',
  warnings: [],
  ...extra,
});
const reading = (items: StoreItem[], extra: Partial<StoreCatalogReading> = {}): StoreCatalogReading => ({
  catalog: 'COMPLETE',
  inventory: 'COMPLETE',
  issues: [],
  items,
  hiddenSlugs: [],
  ...extra,
});
const CUT = { stage: 'list', code: 'NETWORK', message: 'página 2: corte de red' } as const;

describe('Tienda (integración)', () => {
  let app: INestApplication<App>;
  let workers: TestingModule;
  let worker: StoreSyncWorker;
  let owner: PrismaClient;
  let store: Awaited<ReturnType<typeof fakeStore>>;
  let real: StoreGateway;
  let routes: Record<string, Handler>;
  // Cambian en cada test: los proveedores los leen en el momento.
  let read: (options?: { signal?: AbortSignal }) => Promise<StoreCatalogReading>;
  let show: StoreGateway['readProduct'];
  const settings: StoreSettings = { origin: null, currency: 'USD', hasAccount: true, error: null };

  const tenants: string[] = [];
  const emails: string[] = [];
  let principal: string;
  let a: string;
  let b: string;
  let cookieA: string;
  let cookieB: string;
  let readerA: string;
  let personA: string;
  const SERIES = `TIENDA-${randomUUID().slice(0, 6)}`;

  const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, cookie = cookieA) => webClient(app)[method](path).set('Cookie', cookie);
  const get = async (path: string, cookie = cookieA) => (await call('get', path, cookie).expect(200)).body as Json;
  const at = (day: string, hour = '15') => new Date(`${day}T${hour}:00:00.000Z`);
  const connect = (tenantId: string) => owner.storeConnection.create({ data: { tenantId, baseUrl: settings.origin! } });
  const runs = (tenantId = a) => owner.storeSyncRun.findMany({ where: { tenantId }, orderBy: { startedAt: 'asc' } });
  const photos = (externalId: string, tenantId = a) =>
    owner.storeProductSnapshot.findMany({ where: { tenantId, storeProduct: { externalId } }, orderBy: { day: 'asc' } });
  const product = (externalId: string, tenantId = a) => owner.storeProduct.findFirstOrThrow({ where: { tenantId, externalId } });
  /** Una lectura diaria de `items` en la fecha dada. */
  const readOn = async (day: string, items: StoreItem[], extra: Partial<StoreCatalogReading> = {}, hour?: string) => {
    read = async () => reading(items, extra);
    await worker.tick(at(day, hour));
  };
  const stop = (tenantId: string, killSwitch: boolean) =>
    owner.systemSettings.upsert({ where: { tenantId }, create: { tenantId, autonomyPolicies: {}, budgets: {}, killSwitch }, update: { killSwitch } });
  const wipe = async () => {
    // La principal también lee en algún test: solo se borra lo que salió de ahí.
    const created = await owner.tenantProduct.findMany({ where: { storeProducts: { some: {} } }, select: { id: true } });
    for (const table of ['store_product_snapshot', 'store_product', 'store_sync_run', 'store_connection']) await owner.$executeRawUnsafe(`DELETE FROM ${table}`);
    await owner.backgroundTask.deleteMany({ where: { type: 'store_sync' } });
    await owner.notification.deleteMany({ where: { entityType: 'store_sync_run' } });
    await owner.tenantRateUsage.deleteMany({ where: { tenantId: { in: [a, b] } } });
    await owner.tenantProduct.deleteMany({ where: { OR: [{ tenantId: { in: [a, b] } }, { id: { in: created.map((p) => p.id) } }] } });
  };

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    routes = {};
    store = await fakeStore(
      Object.fromEntries(
        ['/api/public/products', '/api/public/products_slugs', '/api/products', '/api/login', '/api/public/products/producto-1'].map((path) => [
          path,
          (request, response) => (routes[path] ? routes[path](request, response) : reply(response, 404, { message: 'Product not found.', data: [] })),
        ]),
      ),
    );
    settings.origin = store.baseUrl;
    // El cliente de verdad, sin la pausa de un segundo entre peticiones.
    const client = createTioDominClient({ baseUrl: store.baseUrl, currency: 'USD', account: { user: USER, password: PASSWORD } }, { sleep: async () => undefined });
    real = createTioDominGateway(client, { currency: 'USD' });
    const gateway: StoreGateway = {
      readCatalog: (options) => read(options),
      readProduct: (slug, options) => show(slug, options),
      readBrands: (options) => real.readBrands(options),
      readCategories: (options) => real.readCategories(options),
    };

    app = await bootApi((builder) => builder.overrideProvider(STORE_SETTINGS).useValue(settings));
    workers = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(STORE_SETTINGS).useValue(settings)
      .overrideProvider(STORE_GATEWAY).useValue(gateway)
      .compile();
    worker = workers.get(StoreSyncWorker, { strict: false });
    owner = await createOwnerPrisma();
    principal = (await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } })).id;
    a = (await createTenant(owner, 'TiendaA')).id;
    b = (await createTenant(owner, 'TiendaB')).id;
    tenants.push(a, b);
    const dueno = await templateRoleId(owner, 'dueno');
    const [ownerA, ownerB, viewerA] = [await createMember(owner, a, dueno), await createMember(owner, b, dueno), await createMember(owner, a, await templateRoleId(owner, 'solo-lectura'))];
    emails.push(ownerA.email, ownerB.email, viewerA.email);
    personA = ownerA.id;
    cookieA = await sessionCookie(ownerA.id);
    cookieB = await sessionCookie(ownerB.id);
    readerA = await sessionCookie(viewerA.id);
    await owner.exchangeRateSeries.create({ data: { key: SERIES, name: 'Serie de la tienda' } });
  });

  beforeEach(async () => {
    await wipe();
    // La principal se conecta sola: parada, para que cada test solo lea lo suyo.
    await stop(principal, true);
    await stop(a, false);
    read = async () => reading([item(1)]);
    show = async () => null;
    settings.currency = 'USD';
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await workers?.close();
    if (owner) {
      await wipe();
      await owner.systemSettings.deleteMany({ where: { tenantId: principal } });
      await cleanupTenants(tenants, emails);
      await owner.exchangeRate.deleteMany({ where: { series: { key: SERIES } } });
      await owner.exchangeRateSeries.deleteMany({ where: { key: SERIES } });
      await owner.$disconnect();
    }
    await app?.close();
    await store?.close();
  });

  describe('lectura diaria', () => {
    it('lee la tienda simulada, guarda una foto por producto y lo deja auditado', async () => {
      await connect(a);
      read = (options) => real.readCatalog(options);
      routes['/api/login'] = (_, res) => reply(res, 200, sample.login('token-1'));
      routes['/api/public/products'] = (_, res) => reply(res, 200, sample.publicPage([sample.product(1), sample.variable(2), sample.combo(12)]));
      routes['/api/public/products_slugs'] = (_, res) => reply(res, 200, [{ loc: '/products/producto-1' }, { loc: '/products/producto-2' }, { loc: '/store?category=6' }]);
      routes['/api/products'] = (_, res) => reply(res, 200, sample.accountPage([sample.accountProduct(1), sample.accountProduct(2)]));
      await worker.tick(at('2026-12-10'));

      const [run] = await runs();
      expect(run).toMatchObject({ status: 'COMPLETADA', catalogState: 'COMPLETA', inventoryState: 'COMPLETA', productsSeen: 3, errors: [] });
      expect(run.endedAt).not.toBeNull();
      const [one] = await photos('product:1');
      expect(one).toMatchObject({ syncRunId: run.id, currency: 'USD', available: true, warnings: [], rateSeries: null });
      expect([one.price, one.salePrice, one.priceUsd, one.salePriceUsd, one.stock, one.sold].map(Number)).toEqual([150, 120.5, 150, 120.5, 7, 40]);
      const [two] = await photos('product:2');
      expect(two).toMatchObject({ salePrice: null, stock: null, sold: null, available: null });
      expect([two.priceFrom, two.priceTo, two.priceFromUsd, two.priceToUsd].map(Number)).toEqual([10, 1020.5, 10, 1020.5]);
      expect(two.warnings).toContain('VARIANT_STOCK_UNKNOWN');
      expect(await product('product:2')).toMatchObject({ hasVariants: true, category: 'Paneles', categories: ['Paneles'], sku: 'P-2' });
      expect(await product('combo:12')).toMatchObject({ sku: 'C-12', hasVariants: false });
      expect(await owner.auditEvent.findMany({ where: { entityId: run.id } })).toMatchObject([{ tenantId: a, action: 'tienda.leer.completada', actorType: 'SYSTEM', origin: 'SISTEMA', userId: null }]);
      expect(await owner.storeConnection.findFirst({ where: { tenantId: a } })).toMatchObject({ status: 'CONECTADA', lastError: null, lastSyncAt: run.endedAt });
    });

    it('una vez al día, en hora de Cuba: el día cambia allí, no en UTC', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1)]);
      await worker.tick(at('2026-12-10', '20'));
      // 2 de la madrugada del 11 en UTC son las 21 del 10 en Cuba.
      await worker.tick(at('2026-12-11', '02'));
      expect(await runs()).toHaveLength(1);
      await worker.tick(at('2026-12-11', '12'));
      expect((await photos('product:1')).map((p) => p.day.toISOString().slice(0, 10))).toEqual(['2026-12-10', '2026-12-11']);
    });

    it('la principal se conecta sola; otra empresa, solo si tiene su conexión', async () => {
      await stop(principal, false);
      await readOn('2026-12-10', [item(1)]);
      expect(await owner.storeConnection.findMany({ select: { tenantId: true } })).toEqual([{ tenantId: principal }]);
      expect(await runs(principal)).toHaveLength(1);
    });

    it('el fallo de una empresa no frena a las demás', async () => {
      await connect(a);
      await connect(b);
      let first = true;
      read = async () => {
        if (first) {
          first = false;
          throw new Error('algo inesperado con un detalle interno');
        }
        return reading([item(1)]);
      };
      await worker.tick(at('2026-12-10'));
      const all = [...(await runs(a)), ...(await runs(b))];
      expect(all.map((r) => r.status).sort()).toEqual(['COMPLETADA', 'FALLIDA']);
      expect(JSON.stringify(all)).not.toContain('detalle interno');
    });

    it('una tienda que no da nada es una lectura fallida: no toca los productos y avisa una vez', async () => {
      await connect(a);
      await readOn('2026-12-09', [item(1)]);
      await readOn('2026-12-10', [], { catalog: 'PARTIAL', inventory: 'PARTIAL', issues: [CUT] });
      const last = (await runs()).at(-1);
      expect(last).toMatchObject({ status: 'FALLIDA', productsSeen: 0, errors: [CUT] });
      expect(await photos('product:1')).toHaveLength(1);
      expect(await owner.storeConnection.findFirst({ where: { tenantId: a } })).toMatchObject({ status: 'CON_ERROR', lastError: CUT.message });
      await readOn('2026-12-10', [], { catalog: 'PARTIAL', issues: [CUT] }, '17');
      expect(await owner.notification.count({ where: { tenantId: a, kind: 'RUN_FAILED' } })).toBe(1);
      // Al recuperarse, el mismo día queda completo.
      await readOn('2026-12-10', [item(1)], {}, '19');
      expect(await photos('product:1')).toHaveLength(2);
      expect(await owner.storeConnection.findFirst({ where: { tenantId: a } })).toMatchObject({ status: 'CONECTADA', lastError: null });
    });
  });

  describe('una sola lectura a la vez', () => {
    it('la pide una persona, la hace el trabajador, y una segunda petición da 409', async () => {
      await connect(a);
      const asked = await call('post', '/store/sync').expect(201);
      expect(asked.body).toMatchObject({ status: 'EN_CURSO', queued: true });
      const both = await Promise.all([call('post', '/store/sync'), call('post', '/store/sync')]);
      expect(both.map((r) => [r.status, r.body.error.code])).toEqual([[409, 'STORE_SYNC_RUNNING'], [409, 'STORE_SYNC_RUNNING']]);
      expect((await get('/store/status')).running).toMatchObject({ id: asked.body.id, queued: true });
      await worker.tick();
      const [run, ...more] = await runs();
      expect(more).toEqual([]);
      expect(run).toMatchObject({ id: asked.body.id, status: 'COMPLETADA' });
      expect(await owner.backgroundTask.findMany({ where: { type: 'store_sync', tenantId: a } })).toMatchObject([{ status: 'COMPLETED', userId: personA }]);
      const events = await owner.auditEvent.findMany({ where: { entityId: run.id }, orderBy: { occurredAt: 'asc' } });
      expect(events.map((e) => [e.action, e.userId, e.origin])).toEqual([['tienda.leer', personA, 'WEB'], ['tienda.leer.completada', personA, 'SISTEMA']]);
    });

    it('dos peticiones simultáneas dejan una sola lectura', async () => {
      await connect(a);
      const all = await Promise.all([1, 2, 3, 4].map(() => call('post', '/store/sync')));
      expect(all.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409, 409, 409]);
      expect(await runs()).toHaveLength(1);
    });

    it('una lectura cortada por una caída se cierra al arrancar y la del día se repite', async () => {
      await connect(a);
      let release = () => {};
      read = () => new Promise((resolve) => (release = () => resolve(reading([item(1)]))));
      const lost = worker.tick(at('2026-12-10'));
      await until(async () => (await owner.backgroundTask.count({ where: { type: 'store_sync', tenantId: a, status: 'RUNNING' } })) === 1, 'la lectura empieza');
      // Otro proceso arranca: para él, esa lectura es de uno que se cayó.
      await worker.recover(at('2026-12-10', '16'));
      expect(await runs()).toMatchObject([{ status: 'FALLIDA' }]);
      // Si el primero seguía vivo, ya no puede escribir nada.
      release();
      await lost;
      expect(await owner.storeProduct.count({ where: { tenantId: a } })).toBe(0);
      expect(await runs()).toMatchObject([{ status: 'FALLIDA' }]);
      await readOn('2026-12-10', [item(1)], {}, '18');
      expect((await runs()).map((r) => r.status)).toEqual(['FALLIDA', 'COMPLETADA']);
    });

    it('al arrancar, una lectura pedida y sin empezar no se pierde', async () => {
      await connect(a);
      await call('post', '/store/sync').expect(201);
      await worker.recover();
      expect(await runs()).toMatchObject([{ status: 'EN_CURSO' }]);
      await worker.tick();
      expect(await runs()).toMatchObject([{ status: 'COMPLETADA' }]);
    });
  });

  describe('parada de emergencia', () => {
    it('con ella no se lee ni se puede pedir; lo ya pedido espera', async () => {
      await connect(a);
      await call('post', '/store/sync').expect(201);
      await stop(a, true);
      const spy = vi.fn(async () => reading([item(1)]));
      read = spy;
      await worker.tick();
      expect(spy).not.toHaveBeenCalled();
      expect(await runs()).toMatchObject([{ status: 'EN_CURSO' }]);
      expect((await call('post', '/store/sync')).body.error.code).toBe('KILL_SWITCH');
      await stop(a, false);
      await worker.tick();
      expect(await runs()).toMatchObject([{ status: 'COMPLETADA' }]);
    });

    it('a mitad de lectura la corta sin guardar nada', async () => {
      await connect(a);
      worker.watchMs = 20;
      read = async (options) => {
        await stop(a, true);
        await new Promise((resolve) => options!.signal!.addEventListener('abort', resolve));
        return reading([item(1)], { catalog: 'PARTIAL', issues: [{ stage: 'list', code: 'CANCELLED', message: 'cancelada' }] });
      };
      await worker.tick(at('2026-12-10'));
      expect(await runs()).toMatchObject([{ status: 'FALLIDA' }]);
      expect(await owner.storeProduct.count({ where: { tenantId: a } })).toBe(0);
      // Parar es cosa de una persona: no es un fallo que avisar.
      expect(await owner.notification.count({ where: { tenantId: a, kind: 'RUN_FAILED' } })).toBe(0);
    });
  });

  describe('foto del día', () => {
    it('repetir la lectura actualiza la foto, y una parcial no la empeora ni borra las que no vio', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1), item(2)]);
      await call('post', '/store/sync').expect(201);
      await readOn('2026-12-10', [item(1, { salePrice: '99', stock: null, sold: null })], { catalog: 'PARTIAL', inventory: 'PARTIAL', issues: [CUT] }, '20');
      const [one, ...more] = await photos('product:1');
      expect(more).toEqual([]);
      const [, second] = await runs();
      expect(one.syncRunId).toBe(second.id);
      expect([one.salePrice, one.salePriceUsd, one.stock, one.sold].map(Number)).toEqual([99, 99, 7, 40]);
      expect(await photos('product:2')).toHaveLength(1);
    });

    it('un nombre con caracteres nulos no impide guardar', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1, { name: 'Panel\0 solar' }), item(2)]);
      expect((await product('product:1')).name).toBe('Panel solar');
      expect(await photos('product:2')).toHaveLength(1);
    });

    it('lo que ya se sabía del producto no se pierde si esta vez no vino', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1)]);
      await readOn('2026-12-11', [item(1, { sku: null, brand: null, categories: [], hasVariants: null, name: 'Otro nombre' })]);
      expect(await product('product:1')).toMatchObject({ sku: 'P-1', brand: 'Marca Uno', categories: ['Paneles'], hasVariants: false, name: 'Otro nombre' });
    });
  });

  describe('en dólares', () => {
    const cup = (extra: Partial<StoreItem> = {}) => item(1, { currency: 'CUP', regularPrice: '42000', salePrice: '21000', ...extra });
    const useSeries = async () => {
      const series = await owner.exchangeRateSeries.findUniqueOrThrow({ where: { key: SERIES } });
      await owner.exchangeRate.createMany({
        data: [['2026-12-08', '400'], ['2026-12-10', '420'], ['2026-12-11', '500']].map(([date, rate]) => ({ seriesId: series.id, from: 'USD', to: 'CUP', date: new Date(date), rate })),
        skipDuplicates: true,
      });
      // Solo la de ventas: otro uso no vale.
      await owner.tenantRateUsage.create({ data: { tenantId: a, usage: 'VENTAS', seriesId: series.id } });
    };

    it('con la tasa de ventas de ese día', async () => {
      await connect(a);
      await useSeries();
      await readOn('2026-12-10', [cup()]);
      const [photo] = await photos('product:1');
      expect([photo.price, photo.priceUsd, photo.salePriceUsd].map(Number)).toEqual([42000, 100, 50]);
      expect(photo.rate?.toFixed(10)).toBe('0.0023809524');
      expect(photo).toMatchObject({ currency: 'CUP', rateSeries: SERIES, rateDate: new Date('2026-12-10'), warnings: [] });
    });

    it('en varios lotes, cada uno con su importe', async () => {
      await connect(a);
      await useSeries();
      const count = 120;
      await readOn('2026-12-10', Array.from({ length: count }, (_, i) => item(i + 1, { currency: 'CUP', regularPrice: String(42000 + i), salePrice: String(21000 + i) })));
      expect(await owner.storeProductSnapshot.count({ where: { tenantId: a, priceUsd: { not: null } } })).toBe(count);
    });

    it('sin serie elegida, o sin tasa para ese día, queda sin dólares y con su aviso', async () => {
      await connect(a);
      await readOn('2026-12-06', [cup()]);
      await useSeries();
      await readOn('2026-12-07', [cup()]);
      const both = await photos('product:1');
      expect(both.map((p) => p.warnings)).toEqual([['USD_NO_SERIES'], ['USD_NO_RATE']]);
      for (const p of both) expect(p).toMatchObject({ priceUsd: null, salePriceUsd: null, rate: null, rateDate: null, rateSeries: null });
      expect(both.map((p) => Number(p.price))).toEqual([42000, 42000]);
    });

    it('si la tasa llega más tarde el mismo día, otra lectura completa los dólares', async () => {
      await connect(a);
      await readOn('2026-12-10', [cup()], { inventory: 'PARTIAL' });
      await useSeries();
      await readOn('2026-12-10', [cup()], {}, '18');
      expect(await photos('product:1')).toMatchObject([{ warnings: [], rateSeries: SERIES }]);
    });
  });

  describe('ausencias', () => {
    const presence = async () => Object.fromEntries(((await get('/store/products')).items as Json[]).map((p) => [p.externalId, p.presence]));

    it('solo un catálogo completo da un producto por retirado; un combo, nunca', async () => {
      await connect(a);
      const combo = item(9, { externalId: 'combo:9', kind: 'combo', slug: 'combo-9', sku: 'C-9' });
      await readOn('2026-12-10', [item(1), item(2), item(3), combo]);
      expect(await presence()).toEqual({ 'product:1': 'VISIBLE', 'product:2': 'VISIBLE', 'product:3': 'VISIBLE', 'combo:9': 'VISIBLE' });

      await readOn('2026-12-11', [item(1)], { catalog: 'PARTIAL', issues: [CUT] });
      expect(await presence()).toEqual({ 'product:1': 'VISIBLE', 'product:2': 'SIN_CONFIRMAR', 'product:3': 'SIN_CONFIRMAR', 'combo:9': 'SIN_CONFIRMAR' });

      await readOn('2026-12-12', [item(1)], { hiddenSlugs: ['producto-3', 'combo-9'] });
      expect(await presence()).toEqual({ 'product:1': 'VISIBLE', 'product:2': 'RETIRADO', 'product:3': 'OCULTO', 'combo:9': 'SIN_CONFIRMAR' });
      // De lo que no se leyó no hay foto: ni 0 ni nada.
      expect(await photos('product:2')).toHaveLength(1);
      expect(((await get('/store/products?presence=RETIRADO')).items as Json[]).map((p) => p.externalId)).toEqual(['product:2']);
      expect(((await get('/store/products?presence=SIN_CONFIRMAR')).items as Json[]).map((p) => p.externalId)).toEqual(['combo:9']);
      expect((await get('/store/products?presence=VISIBLE')).total).toBe(1);
      expect((await get('/store/products?presence=OCULTO')).total).toBe(1);

      // Una parcial que no lo menciona no deshace lo de oculto.
      await readOn('2026-12-13', [item(1)], { catalog: 'PARTIAL', issues: [CUT] });
      expect(await presence()).toMatchObject({ 'product:2': 'RETIRADO', 'product:3': 'OCULTO' });

      // Vuelve a verse uno y el oculto desaparece del todo.
      await readOn('2026-12-14', [item(1), item(2)]);
      expect(await presence()).toEqual({ 'product:1': 'VISIBLE', 'product:2': 'VISIBLE', 'product:3': 'RETIRADO', 'combo:9': 'SIN_CONFIRMAR' });
    });
  });

  describe('unión con nuestros productos', () => {
    const ours = (sku: string, name = `Nuestro ${sku}`, tenantId = a) => owner.tenantProduct.create({ data: { tenantId, sku, name } });
    const linkOf = async (externalId: string) => (await product(externalId)).tenantProductId;

    it('por sku exacto, aunque cambien las mayúsculas; sin mirar los de otra empresa', async () => {
      await connect(a);
      const mine = await ours('p-1');
      await ours('P-2', 'De otra empresa', b);
      // Un combo no se crea en Productos (ver store-own-products), pero sí se une.
      const combo = item(2, { externalId: 'combo:2', kind: 'combo' });
      await readOn('2026-12-10', [item(1), combo]);
      expect(await linkOf('product:1')).toBe(mine.id);
      expect(await linkOf('combo:2')).toBeNull();
      expect(await owner.tenantProduct.count({ where: { tenantId: a } })).toBe(1);
      // Si nuestro producto se crea después, la siguiente lectura lo une.
      const late = await ours('P-2');
      await readOn('2026-12-11', [item(1), combo]);
      expect(await linkOf('combo:2')).toBe(late.id);
      const last = (await runs()).at(-1)!;
      const [event] = await owner.auditEvent.findMany({ where: { entityId: last.id } });
      expect((event.after as Json).linked).toEqual([{ storeProductId: (await product('combo:2')).id, productId: late.id }]);
    });

    it('un sku repetido en la tienda o un producto archivado no se unen solos', async () => {
      await connect(a);
      const twin = await ours('DOBLE');
      const old = await ours('VIEJO');
      await owner.tenantProduct.update({ where: { id: old.id }, data: { archivedAt: new Date() } });
      await readOn('2026-12-10', [item(1, { sku: 'DOBLE' }), item(2, { sku: 'doble' }), item(3, { sku: 'VIEJO' })]);
      for (const id of [1, 2, 3]) expect(await linkOf(`product:${id}`)).toBeNull();
      const { items } = await get('/store/products');
      expect((items as Json[]).map((p) => p.suggestion?.id ?? null)).toEqual([twin.id, twin.id, null]);
      expect(items[0].suggestion).toMatchObject({ sku: 'DOBLE', reason: 'SKU' });
    });

    it('sin sku igual, propone uno por el nombre y lo confirma una persona', async () => {
      await connect(a);
      const panel = await ours('PAN-550', 'Panel solar Jinko 550 W');
      await ours('CAB-1', 'Cable de cobre');
      await readOn('2026-12-10', [item(1, { name: 'Panel solar Jinko 550W' }), item(2, { name: 'Zapatos' })]);
      const { items } = await get('/store/products');
      expect(items[0]).toMatchObject({ product: null, suggestion: { id: panel.id, sku: 'PAN-550', reason: 'NOMBRE' } });
      expect(items[1].suggestion).toBeNull();
      expect(await linkOf('product:1')).toBeNull();

      const linked = await call('put', `/store/products/${items[0].id}/link`).send({ productId: panel.id }).expect(200);
      expect(linked.body).toMatchObject({ id: items[0].id, product: { id: panel.id, sku: 'PAN-550' }, suggestion: null });
      expect((await get(`/store/products?productId=${panel.id}`)).items).toMatchObject([{ externalId: 'product:1' }]);
      // «Zapatos» no se parece a nada: se creó.
      expect((await get('/store/products?linked=true')).total).toBe(2);
    });

    it('la lectura no cambia una unión hecha a mano ni deshace una separación', async () => {
      await connect(a);
      await ours('P-1');
      const other = await ours('OTRO');
      await readOn('2026-12-10', [item(1), item(2)]);
      const one = await product('product:1');
      await call('put', `/store/products/${one.id}/link`).send({ productId: other.id }).expect(200);
      await readOn('2026-12-11', [item(1)]);
      expect(await linkOf('product:1')).toBe(other.id);

      await call('delete', `/store/products/${one.id}/link`).expect(200);
      await readOn('2026-12-12', [item(1)]);
      expect(await linkOf('product:1')).toBeNull();
      expect(await owner.auditEvent.findMany({ where: { entityId: one.id }, orderBy: { occurredAt: 'asc' }, select: { action: true, userId: true } })).toEqual([
        { action: 'tienda.unir', userId: personA },
        { action: 'tienda.separar', userId: personA },
      ]);
    });

    it('sin cuenta, el sku de lo que aún no lo tiene se pide a su ficha, una sola vez', async () => {
      await connect(a);
      const mine = await ours('P-1');
      const asked: string[] = [];
      show = async (slug) => {
        asked.push(slug);
        const { externalId, kind, name, brand, categories } = item(1);
        return slug === 'producto-1' ? { externalId, kind, slug, sku: 'P-1', name, brand, categories } : null;
      };
      const bare = [item(1, { sku: null, stock: null, sold: null }), item(2, { stock: null, sold: null })];
      await readOn('2026-12-10', bare, { inventory: 'NOT_CONFIGURED' });
      await readOn('2026-12-11', bare, { inventory: 'NOT_CONFIGURED' });
      expect(asked).toEqual(['producto-1']);
      expect(await linkOf('product:1')).toBe(mine.id);
      expect((await runs())[0]).toMatchObject({ status: 'COMPLETADA', inventoryState: 'SIN_CONFIGURAR' });
    });
  });

  describe('vendidos y evolución', () => {
    it('resta fotos de días seguidos; si no se puede, dice por qué', async () => {
      await connect(a);
      for (const [day, sold] of [['01', '40'], ['02', '43'], ['04', '50'], ['05', '48'], ['06', null], ['07', '60']] as const) await readOn(`2026-12-${day}`, [item(1, { sold })]);
      const { id } = await product('product:1');
      // El historial cuenta hacia atrás desde hoy: se pide de sobra.
      const { product: head, photos: list } = await get(`/store/products/${id}/history?days=365`);
      expect(head).toMatchObject({ id, externalId: 'product:1' });
      expect((list as Json[]).map((p) => [p.day, p.sold, p.soldInDay, p.soldNote])).toEqual([
        ['2026-12-01', '40.0000', null, 'PRIMERA_FOTO'],
        ['2026-12-02', '43.0000', '3.0000', null],
        ['2026-12-04', '50.0000', null, 'HUECO_DE_DIAS'],
        ['2026-12-05', '48.0000', null, 'ACUMULADO_BAJA'],
        ['2026-12-06', null, null, 'SIN_DATO'],
        ['2026-12-07', '60.0000', null, 'SIN_DATO'],
      ]);
      expect(list[1]).toMatchObject({ readAt: at('2026-12-02').toISOString(), currency: 'USD', price: '150.0000', salePriceUsd: '120.5000', stock: '7.0000', available: true });
      const { items } = await get('/store/products');
      expect(items[0].latest).toMatchObject({ day: '2026-12-07', soldInDay: null, soldNote: 'SIN_DATO' });
      expect((await get('/store/status')).historySince).toBe('2026-12-01');
    });
  });

  describe('rutas', () => {
    it('leer pide tienda.ver; lo demás, tienda.configurar', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1)]);
      const { id } = await product('product:1');
      for (const path of ['/store/status', '/store/products', `/store/products/${id}/history`]) {
        await call('get', path, readerA).expect(200);
        await webClient(app).get(path).expect(401);
      }
      await call('post', '/store/sync', readerA).expect(403);
      await call('put', `/store/products/${id}/link`, readerA).send({ productId: randomUUID() }).expect(403);
      await call('delete', `/store/products/${id}/link`, readerA).expect(403);
    });

    it('lo de otra empresa no existe', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1)]);
      const before = await product('product:1');
      const { id } = before;
      const theirs = await owner.tenantProduct.create({ data: { tenantId: b, sku: 'P-B', name: 'De B' } });
      const mine = await owner.tenantProduct.create({ data: { tenantId: a, sku: 'X-A', name: 'De A' } });
      await call('get', `/store/products/${id}/history`, cookieB).expect(404);
      await call('put', `/store/products/${id}/link`, cookieB).send({ productId: theirs.id }).expect(404);
      await call('delete', `/store/products/${id}/link`, cookieB).expect(404);
      // Nuestro producto de la tienda con el producto de otra empresa.
      await call('put', `/store/products/${id}/link`).send({ productId: theirs.id }).expect(404);
      await call('put', `/store/products/no-es-uuid/link`).send({ productId: mine.id }).expect(404);
      expect((await product('product:1')).tenantProductId).toBe(before.tenantProductId);
      expect(await get('/store/products', cookieB)).toMatchObject({ items: [], total: 0 });
      // Y para ella la tienda no está configurada.
      expect(await get('/store/status', cookieB)).toMatchObject({ state: 'SIN_CONFIGURAR', lastRun: null });
      expect((await call('post', '/store/sync', cookieB)).body.error.code).toBe('STORE_NOT_CONFIGURED');
    });

    it('busca y pagina', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1, { name: 'Panel solar' }), item(2, { name: 'Cable 100%' }), item(3, { name: 'Panel LED' })]);
      expect(((await get('/store/products?q=panel')).items as Json[]).map((p) => p.name)).toEqual(['Panel LED', 'Panel solar']);
      expect((await get('/store/products?q=100%25')).total).toBe(1);
      expect((await get('/store/products?q=P-3')).total).toBe(1);
      expect(await get('/store/products?page=2&pageSize=2')).toMatchObject({ total: 3, page: 2, pageSize: 2, items: [{ name: 'Panel solar' }] });
      await call('get', '/store/products?pageSize=1000').expect(422);
    });
  });

  describe('filtro de existencias', () => {
    it('cada producto está en un solo grupo, por su última foto; lo dudoso o desconocido nunca es 0', async () => {
      await connect(a);
      await readOn('2026-12-09', [item(1, { stock: '0' }), item(2, { stock: '5' })]);
      await readOn('2026-12-10', [
        item(1, { stock: '3' }),
        item(2, { stock: '0', available: false }),
        item(3, { stock: '-1' }),
        item(4, { stock: '0', available: false, warnings: ['STOCK_ZERO_UNCERTAIN'] }),
        item(5, { stock: null, available: null, warnings: ['VARIANT_STOCK_UNKNOWN'] }),
        item(6, { stock: null, available: false }),
        item(7, { stock: null, available: true }),
      ]);
      const names = async (stock: string, more = '') => ((await get(`/store/products?stock=${stock}${more}`)).items as Json[]).map((p) => p.externalId.slice('product:'.length));
      expect(await names('CON_EXISTENCIAS')).toEqual(['1', '7']);
      expect(await names('SIN_EXISTENCIAS')).toEqual(['2', '3']);
      expect(await names('SIN_CONFIRMAR')).toEqual(['4', '5', '6']);
      expect(await names('SIN_CONFIRMAR', '&q=P-5')).toEqual(['5']);
      expect(await get('/store/products?stock=SIN_CONFIRMAR&pageSize=2')).toMatchObject({ total: 3 });
      expect((await get('/store/products')).total).toBe(7);
      expect((await get('/store/products?stock=SIN_EXISTENCIAS', cookieB)).total).toBe(0);
      await call('get', '/store/products?stock=0').expect(422);
    });

    it('unas existencias de una lectura anterior del mismo día quedan sin confirmar', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1)]);
      read = async () => reading([item(1, { stock: '0', available: false, warnings: ['STOCK_ZERO_UNCERTAIN'] })]);
      await call('post', '/store/sync').expect(201);
      await worker.tick(at('2026-12-10', '18'));
      expect((await photos('product:1'))[0].warnings).toContain('STOCK_FROM_EARLIER_READ');
      expect((await get('/store/products?stock=SIN_CONFIRMAR')).total).toBe(1);
      expect((await get('/store/products?stock=CON_EXISTENCIAS')).total).toBe(0);
    });
  });

  describe('datos de clientes (RULE-026)', () => {
    // Inconfundibles: ningún uuid, fecha ni importe puede contenerlos.
    const CLIENT = 'CLIENTE-SECRETO-ZZ';
    const customer = { favorites_users_ids: [`${CLIENT}-1`], user: { name: `${CLIENT}-nombre`, email: `${CLIENT}@example.test`, phone: `${CLIENT}-tel` } };
    const secrets = () => [CLIENT, 'token-secreto', USER, PASSWORD, store.baseUrl, new URL(store.baseUrl).host];

    it('no llegan a la base, a los registros ni a las respuestas; tampoco la cuenta ni la dirección', async () => {
      const logged: unknown[] = [];
      const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logged.push(args)),
      );
      const output = [process.stdout, process.stderr].map((stream) =>
        vi.spyOn(stream, 'write').mockImplementation((chunk) => {
          logged.push(String(chunk));
          return true;
        }),
      );
      const answers: unknown[] = [];
      try {
        await connect(a);
        await owner.tenantProduct.create({ data: { tenantId: a, sku: 'P-1', name: 'Producto 1' } });
        read = (options) => real.readCatalog(options);
        show = (slug, options) => real.readProduct(slug, options);
        const card = sample.combo(12, customer);
        (card.products as Json[])[0] = { ...(card.products as Json[])[0], ...customer };
        routes['/api/login'] = (_, res) => reply(res, 200, { message: 'ok', token: 'token-secreto', ...customer });
        // Sin slug ni nombre: elementos ilegibles que también llevan clientes.
        routes['/api/public/products'] = (_, res) => reply(res, 200, { ...customer, ...sample.publicPage([sample.product(2, customer), card, { id: 5, ...customer }]) });
        routes['/api/public/products_slugs'] = (_, res) => reply(res, 200, [{ loc: '/products/producto-1', ...customer }, { loc: '/products/producto-2' }]);
        routes['/api/products'] = (_, res) => reply(res, 200, sample.accountPage([sample.accountProduct(2, { ...customer, sku: null })]));
        const detail = sample.detail(1);
        Object.assign(detail.data.product, customer);
        routes['/api/public/products/producto-1'] = (_, res) => reply(res, 200, detail);
        answers.push((await call('post', '/store/sync').expect(201)).body);
        await worker.tick(at('2026-12-10'));
        expect(store.paths()).toEqual(expect.arrayContaining(['POST /api/login', 'GET /api/products', 'GET /api/public/products/producto-1']));
        expect(await runs()).toMatchObject([{ status: 'COMPLETADA', productsSeen: 3 }]);

        // Y cuando la tienda falla con datos dentro del error.
        const broken: Handler = (_, res) => reply(res, 500, { message: `fallo de ${CLIENT}`, ...customer });
        for (const path of Object.keys(routes)) routes[path] = broken;
        await worker.tick(at('2026-12-11'));
        expect((await runs()).at(-1)).toMatchObject({ status: 'FALLIDA' });

        const { id } = await product('product:1');
        for (const path of ['/store/status', '/store/products', `/store/products/${id}/history?days=365`, '/audit', '/notifications', '/tasks']) answers.push(await get(path));
        answers.push((await call('delete', `/store/products/${id}/link`).expect(200)).body);
      } finally {
        for (const spy of [...spies, ...output]) spy.mockRestore();
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      }

      const pg = await createPg('owner');
      const rows: string[] = [];
      try {
        const { rows: tables } = await pg.query<{ name: string }>("SELECT quote_ident(tablename) AS name FROM pg_tables WHERE schemaname = 'public'");
        for (const { name } of tables) {
          const { rows: found } = await pg.query<{ row: string }>(`SELECT to_jsonb(t)::text AS row FROM ${name} t`);
          // La conexión guarda la dirección: es su sitio, y ninguna respuesta la da.
          rows.push(...found.map((r) => (name === 'store_connection' ? r.row.replaceAll(store.baseUrl, '') : r.row)));
        }
      } finally {
        await pg.end();
      }
      expect(rows.some((row) => row.includes('Producto 2'))).toBe(true);
      for (const secret of secrets()) {
        expect(rows.filter((row) => row.includes(secret)), secret).toEqual([]);
        expect(JSON.stringify(answers), secret).not.toContain(secret);
        expect(JSON.stringify(logged), secret).not.toContain(secret);
      }
    });
  });

  describe('sin configurar', () => {
    it('todo arranca igual y el estado lo dice; la empresa conserva lo ya leído', async () => {
      await connect(a);
      await readOn('2026-12-10', [item(1)]);
      const { origin } = settings;
      settings.origin = null;
      try {
        expect(await get('/store/status')).toMatchObject({ state: 'SIN_CONFIGURAR', hasAccount: false, currency: null, running: null });
        expect((await call('post', '/store/sync')).body.error.code).toBe('STORE_NOT_CONFIGURED');
        await worker.tick(at('2026-12-11'));
        expect(await runs()).toHaveLength(1);
        expect((await get('/store/products')).total).toBe(1);
      } finally {
        settings.origin = origin;
      }
    });

    it('el módulo real: sin TIODOMIN_BASE_URL no hay cliente; con ella, uno solo y solo en el trabajador', async () => {
      const compile = () => Test.createTestingModule({ imports: [WorkerModule] }).compile();
      const saved = { ...process.env };
      try {
        for (const key of Object.keys(process.env)) if (key.startsWith('TIODOMIN_')) delete process.env[key];
        const none = await compile();
        expect(none.get(STORE_GATEWAY, { strict: false })).toBeNull();
        expect(none.get(STORE_SETTINGS, { strict: false })).toMatchObject({ origin: null, error: null });
        await none.get(StoreSyncWorker, { strict: false }).tick();
        await none.close();

        Object.assign(process.env, { TIODOMIN_BASE_URL: 'https://tienda.example', TIODOMIN_BASE_CURRENCY: 'USD' });
        const one = await compile();
        const all = one.get<unknown[]>(STORE_GATEWAY, { strict: false, each: true });
        expect(all).toHaveLength(1);
        expect(all[0]).not.toBeNull();
        await one.close();
        expect(() => app.get(STORE_GATEWAY, { strict: false })).toThrow();
      } finally {
        for (const key of Object.keys(process.env)) if (key.startsWith('TIODOMIN_')) delete process.env[key];
        Object.assign(process.env, saved);
      }
    });
  });
});
