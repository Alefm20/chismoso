// Los productos de TioDomin son los nuestros: cada lectura los crea y los une. Lecturas
// simuladas y Postgres real, con la API y el trabajador conectados como chismoso_api.
import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import type { StoreCatalogReading, StoreGateway, StoreItem } from '../src/modules/store/store.gateway.js';
import { STORE_GATEWAY, STORE_SETTINGS, type StoreSettings } from '../src/modules/store/store.settings.js';
import { StoreSyncWorker } from '../src/modules/store/store-sync.worker.js';
import { WorkerModule } from '../src/worker.module.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';

type Json = Record<string, any>;
type Extra = Partial<StoreCatalogReading>;

const item = (id: number, extra: Partial<StoreItem> = {}): StoreItem => ({
  externalId: `product:${id}`, kind: 'product', slug: `producto-${id}`, sku: `P-${id}`, name: `Artículo ${id}`, brand: null, categories: [],
  currency: 'USD', regularPrice: '10', salePrice: '10', priceRange: null, hasVariants: false, available: true, stock: null, sold: null, warnings: [], ...extra,
});
const CUT = { stage: 'list', code: 'NETWORK', message: 'página 2: corte de red' } as const;
const PARTIAL: Extra = { catalog: 'PARTIAL', issues: [CUT] };

describe('Nuestros productos, desde la tienda (integración)', () => {
  let app: INestApplication<App>;
  let workers: TestingModule;
  let worker: StoreSyncWorker;
  let owner: PrismaClient;
  let read: () => Promise<StoreCatalogReading>;
  let a: string;
  let b: string;
  let boss: string;
  let bossB: string;
  let reader: string;
  let hour: number;
  const tenants: string[] = [];
  const emails: string[] = [];
  const settings: StoreSettings = { origin: `https://${randomUUID().slice(0, 8)}.example`, currency: 'USD', hasAccount: false, error: null };

  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, cookie = boss) => webClient(app)[method](path).set('Cookie', cookie);
  const get = async (path: string, cookie = boss) => (await call('get', path, cookie).expect(200)).body as Json;
  /** Una lectura de estos artículos; cada una, un día después de la anterior. */
  const sync = async (items: StoreItem[], extra: Extra = {}) => {
    read = async () => ({ catalog: 'COMPLETE', inventory: 'NOT_CONFIGURED', issues: [], hiddenSlugs: [], items, ...extra });
    await worker.tick(new Date(Date.UTC(2026, 10, 1 + hour++, 15)));
    const run = await owner.storeSyncRun.findFirstOrThrow({ where: { tenantId: a }, orderBy: { startedAt: 'desc' } });
    expect(run).toMatchObject({ status: 'COMPLETADA' });
  };
  const ours = (sku: string, name: string, extra: Json = {}) => owner.tenantProduct.create({ data: { tenantId: a, sku, name, ...extra } });
  const all = () => owner.tenantProduct.findMany({ where: { tenantId: a }, orderBy: { sku: 'asc' } });
  const catalog = async () => (await all()).map((p) => [p.sku, p.name]);
  const inStore = (id: number, kind = 'product') => owner.storeProduct.findFirstOrThrow({ where: { tenantId: a, externalId: `${kind}:${id}` }, include: { tenantProduct: true } });
  const linkOf = async (id: number) => (await inStore(id)).tenantProduct?.sku ?? null;
  const events = (entityType: string) => owner.auditEvent.findMany({ where: { tenantId: a, entityType }, orderBy: { occurredAt: 'asc' } });
  const pending = async () => ((await get('/store/products?pending=true')).items as Json[]).map((p) => [p.externalId, p.pending.sku]);

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const gateway: StoreGateway = {
      readCatalog: () => read(),
      readProduct: async () => null,
      readBrands: async () => ({ items: [], invalid: 0 }),
      readCategories: async () => ({ items: [], invalid: 0 }),
    };
    app = await bootApi((builder) => builder.overrideProvider(STORE_SETTINGS).useValue(settings));
    workers = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(STORE_SETTINGS).useValue(settings)
      .overrideProvider(STORE_GATEWAY).useValue(gateway)
      .compile();
    worker = workers.get(StoreSyncWorker, { strict: false });
    owner = await createOwnerPrisma();
    // La principal se conecta sola: parada, para que solo lea la de prueba.
    const { id: principal } = await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } });
    await owner.systemSettings.upsert({ where: { tenantId: principal }, create: { tenantId: principal, autonomyPolicies: {}, budgets: {}, killSwitch: true }, update: { killSwitch: true } });
  });

  // Empresas nuevas en cada test: la auditoría no se puede borrar por partes.
  beforeEach(async () => {
    a = (await createTenant(owner, 'PropA')).id;
    b = (await createTenant(owner, 'PropB')).id;
    tenants.push(a, b);
    const member = async (tenantId: string, role: string) => {
      const m = await createMember(owner, tenantId, await templateRoleId(owner, role as 'dueno'));
      emails.push(m.email);
      return sessionCookie(m.id);
    };
    [boss, bossB, reader] = [await member(a, 'dueno'), await member(b, 'dueno'), await member(a, 'solo-lectura')];
    await owner.storeConnection.create({ data: { tenantId: a, baseUrl: settings.origin! } });
    hour = 0;
  });

  afterEach(async () => {
    await owner.storeConnection.updateMany({ where: { tenantId: a }, data: { baseUrl: 'https://cerrada.example' } });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await workers?.close();
    if (owner) {
      await owner.systemSettings.deleteMany({ where: { tenant: { isPrincipal: true } } });
      await cleanupTenants(tenants, emails);
      await owner.$disconnect();
    }
    await app?.close();
  });

  describe('crear y unir', () => {
    it('une lo que tiene el mismo sku y crea lo demás, salvo los combos; repetir no cambia nada', async () => {
      await ours('p-1', 'Escrito a mano');
      const combo = item(9, { externalId: 'combo:9', kind: 'combo', sku: 'C-9' });
      const items = [item(1), item(2, { brand: 'HP', categories: ['Tóner'] }), combo];
      await sync(items);
      expect(await catalog()).toEqual([['p-1', 'Escrito a mano'], ['P-2', 'Artículo 2']]);
      expect([await linkOf(1), await linkOf(2)]).toEqual(['p-1', 'P-2']);
      expect((await inStore(9, 'combo')).tenantProductId).toBeNull();
      const created = (await inStore(2)).tenantProduct!;
      expect(created.masterProductId).toBeNull();
      expect(await events('tenant_product')).toMatchObject([
        { actorType: 'SYSTEM', origin: 'SISTEMA', action: 'tienda.producto.crear', entityId: created.id, after: { sku: 'P-2', name: 'Artículo 2' } },
      ]);
      expect((await get('/store/status')).products).toEqual({ total: 3, unlinked: 1, pending: 0, createdLastRun: 1 });

      const before = [await all(), (await events('tenant_product')).length, (await events('store_product')).length];
      await sync(items);
      expect([await all(), (await events('tenant_product')).length, (await events('store_product')).length]).toEqual(before);
      expect((await get('/store/status')).products.createdLastRun).toBe(0);
    });

    it('sin sku, o con uno repetido en la tienda, lleva uno propio y estable', async () => {
      await sync([item(1, { sku: null }), item(2, { sku: 'DOBLE' }), item(3, { sku: 'doble' }), item(4, { sku: 'x'.repeat(80) })]);
      expect((await all()).map((p) => p.sku)).toEqual(['TIODOMIN-1', 'TIODOMIN-2', 'TIODOMIN-3', 'TIODOMIN-4']);
      await sync([item(1, { sku: null }), item(2, { sku: 'DOBLE' }), item(3, { sku: 'doble' })]);
      expect(await all()).toHaveLength(4);
    });

    it('al saberse el sku de la tienda sustituye al propio, solo si está libre y nadie lo cambió', async () => {
      const none = [1, 2, 3].map((id) => item(id, { sku: null }));
      await sync(none);
      await ours('P-2', 'Otra cosa');
      await call('patch', `/products/${(await inStore(3)).tenantProductId}`).send({ sku: 'MIO' }).expect(200);
      await sync([item(1), item(2), item(3)]);
      expect([await linkOf(1), await linkOf(2), await linkOf(3)]).toEqual(['P-1', 'TIODOMIN-2', 'MIO']);
      expect((await events('tenant_product')).at(-1)).toMatchObject({ actorType: 'SYSTEM', action: 'tienda.producto.sku', before: { sku: 'TIODOMIN-1' }, after: { sku: 'P-1' } });
    });

    it('una lectura parcial crea lo que leyó y no marca nada como desaparecido', async () => {
      await sync([item(1), item(2)]);
      await sync([item(1), item(3)], PARTIAL);
      expect((await all()).map((p) => p.sku)).toEqual(['P-1', 'P-2', 'P-3']);
      const seen = async () => Object.fromEntries(((await get('/products')).items as Json[]).map((p) => [p.sku, p.store.presence]));
      expect(await seen()).toEqual({ 'P-1': 'VISIBLE', 'P-2': 'SIN_CONFIRMAR', 'P-3': 'VISIBLE' });
      await sync([item(1), item(3)]);
      expect(await seen()).toEqual({ 'P-1': 'VISIBLE', 'P-2': 'RETIRADO', 'P-3': 'VISIBLE' });
      expect((await all()).every((p) => p.archivedAt === null)).toBe(true);
    });

    it('un artículo que vuelve con otro id y el mismo sku no se duplica: pregunta', async () => {
      await sync([item(1)]);
      await sync([item(5, { sku: 'P-1', name: 'Artículo 1' })]);
      expect(await all()).toHaveLength(1);
      expect(await pending()).toEqual([['product:5', 'P-1']]);
    });

    it('un alta a mano a la vez no duplica ni rompe la lectura', async () => {
      const ids = Array.from({ length: 12 }, (_, i) => i + 1);
      const [answers] = await Promise.all([
        Promise.all(ids.map((id) => call('post', '/products').send({ sku: `p-${id}`, name: `A mano ${id}` }))),
        sync(ids.map((id) => item(id))),
      ]);
      expect(answers.every((r) => r.status === 201 || r.body.error.code === 'SKU_EXISTS')).toBe(true);
      expect((await all()).map((p) => p.sku.toUpperCase()).sort()).toEqual(ids.map((id) => `P-${id}`).sort());
      await sync(ids.map((id) => item(id)));
      expect(await owner.storeProduct.count({ where: { tenantId: a, tenantProductId: null } })).toBe(0);
    });

    it('nada de esto toca a otra empresa', async () => {
      await owner.tenantProduct.create({ data: { tenantId: b, sku: 'P-1', name: 'De B' } });
      await sync([item(1)]);
      expect(await linkOf(1)).toBe('P-1');
      expect((await inStore(1)).tenantProduct).toMatchObject({ tenantId: a, name: 'Artículo 1' });
      expect(await owner.tenantProduct.findMany({ where: { tenantId: b } })).toMatchObject([{ name: 'De B' }]);
      expect((await get('/products', bossB)).items).toMatchObject([{ sku: 'P-1', store: null }]);
    });
  });

  describe('nombre parecido', () => {
    const toner = item(1, { sku: 'HP-12A', name: 'TONER HP 12A COMPATIBLE' });

    it('queda pendiente, también al repetir; «es el mismo» lo une', async () => {
      const mine = await ours('TONER-NEGRO-COMPATIBLE-CON-HP-12A', 'Tóner negro compatible con HP 12A');
      await sync([toner, item(2, { sku: 'HP-17A', name: 'TONER HP 17A COMPATIBLE' })]);
      // Otro modelo no es parecido: se crea.
      expect([await linkOf(1), await linkOf(2)]).toEqual([null, 'HP-17A']);
      expect(await pending()).toEqual([['product:1', mine.sku]]);
      expect((await get('/store/status')).products).toMatchObject({ pending: 1, createdLastRun: 1 });
      const marks = (await events('store_product')).length;
      await sync([toner]);
      expect((await events('store_product')).length).toBe(marks);

      const { id } = await inStore(1);
      const { body } = await call('put', `/store/products/${id}/link`).send({ productId: mine.id }).expect(200);
      expect(body).toMatchObject({ pending: null, product: { id: mine.id } });
      await sync([{ ...toner, name: 'Toner 12A nuevo nombre' }]);
      // Es nuestro nombre, no el de la tienda.
      expect((await inStore(1)).tenantProduct).toMatchObject({ id: mine.id, name: mine.name });
      expect(await pending()).toEqual([]);
    });

    it('sigue pendiente aunque el nuestro cambie de nombre; «es otro» lo crea, una sola vez', async () => {
      const mine = await ours('X-1', 'Tóner HP 12A');
      await sync([toner]);
      await call('patch', `/products/${mine.id}`).send({ name: 'Tambor' }).expect(200);
      await sync([toner]);
      expect(await pending()).toEqual([['product:1', 'X-1']]);

      const path = `/store/products/${(await inStore(1)).id}/product`;
      const both = await Promise.all([call('post', path), call('post', path)]);
      expect(both.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409]);
      expect(both.find((r) => r.status === 409)!.body.error.code).toBe('STORE_PRODUCT_LINKED');
      expect(await catalog()).toEqual([['HP-12A', toner.name], ['X-1', 'Tambor']]);
      expect((await events('tenant_product')).at(-1)).toMatchObject({ actorType: 'PERSON', action: 'tienda.producto.crear', after: { sku: 'HP-12A' } });
      // Y desde entonces sigue el nombre de la tienda.
      await sync([{ ...toner, name: 'Toner 12A' }]);
      expect((await inStore(1)).tenantProduct?.name).toBe('Toner 12A');
    });

    it('decidir pide tienda.configurar, y lo de otra empresa o un combo no se crea', async () => {
      await ours('X-1', 'Tóner HP 12A');
      await sync([toner, item(9, { externalId: 'combo:9', kind: 'combo', sku: null })]);
      const path = `/store/products/${(await inStore(1)).id}/product`;
      await call('post', path, reader).expect(403);
      await call('post', path, bossB).expect(404);
      expect((await call('post', `/store/products/${(await inStore(9, 'combo')).id}/product`).expect(422)).body.error.code).toBe('STORE_COMBO');
      expect(await all()).toHaveLength(1);
      expect(await get('/store/products?pending=true', reader)).toMatchObject({ total: 1 });
    });

    it('si ya hay dos de la tienda con el sku de uno nuestro, pregunta por los dos', async () => {
      await ours('DOBLE', 'Uno mío');
      await sync([item(1, { sku: 'DOBLE' }), item(2, { sku: 'doble' })]);
      expect(await pending()).toEqual([['product:1', 'DOBLE'], ['product:2', 'DOBLE']]);
      expect(await all()).toHaveLength(1);
    });
  });

  describe('lo que decidió una persona', () => {
    it('lo archivado no se recupera, ni se crea otra vez, ni cambia de nombre', async () => {
      const old = await ours('P-2', 'Viejo', { archivedAt: new Date() });
      const similar = await ours('INVENTADO', 'Tinta HP 664', { archivedAt: new Date() });
      const items = [item(1), item(2), item(3, { name: 'Tinta HP 664 negra' })];
      await sync(items);
      await call('delete', `/products/${(await inStore(1)).tenantProductId}`).expect(200);
      await sync([item(1, { name: 'Otro nombre' }), ...items.slice(1)]);
      expect((await all()).map((p) => [p.sku, p.name, p.archivedAt !== null])).toEqual([['INVENTADO', 'Tinta HP 664', true], ['P-1', 'Artículo 1', true], ['P-2', 'Viejo', true]]);
      expect(await linkOf(2)).toBeNull();
      // Con uno archivado de nombre parecido, pregunta; «es el mismo» lo deja archivado.
      expect(await pending()).toEqual([['product:3', 'INVENTADO']]);
      await call('put', `/store/products/${(await inStore(3)).id}/link`).send({ productId: old.id }).expect(404);
      await call('put', `/store/products/${(await inStore(3)).id}/link`).send({ productId: similar.id }).expect(200);
      await sync(items);
      expect(await owner.tenantProduct.count({ where: { tenantId: a, archivedAt: null } })).toBe(0);
    });

    it('lo separado no se vuelve a unir ni a crear', async () => {
      await sync([item(1)]);
      await call('delete', `/store/products/${(await inStore(1)).id}/link`).expect(200);
      await sync([item(1)]);
      expect(await linkOf(1)).toBeNull();
      expect(await all()).toHaveLength(1);
      expect(await pending()).toEqual([]);
    });

    it('el nombre sigue al de la tienda hasta que lo cambia una persona', async () => {
      await sync([item(1), item(2)]);
      const mine = (await inStore(2)).tenantProductId!;
      await call('patch', `/products/${mine}`).send({ stockOnHand: '3' }).expect(200);
      const renamed = [item(1, { name: 'Nuevo 1' }), item(2, { name: 'Nuevo 2' })];
      await sync(renamed);
      expect(await catalog()).toEqual([['P-1', 'Nuevo 1'], ['P-2', 'Nuevo 2']]);
      const changes = (await events('tenant_product')).filter((e) => e.action === 'tienda.producto.nombre');
      expect(changes).toMatchObject([{ actorType: 'SYSTEM', before: { name: expect.stringContaining('Artículo') } }, { actorType: 'SYSTEM' }]);

      await call('patch', `/products/${mine}`).send({ name: 'El mío' }).expect(200);
      await sync([item(1, { name: 'Tercero 1' }), item(2, { name: 'Tercero 2' })]);
      expect(await catalog()).toEqual([['P-1', 'Tercero 1'], ['P-2', 'El mío']]);
    });
  });

  it('las existencias son las de la última foto; lo que no se sabe no es 0', async () => {
    await ours('SIN-TIENDA', 'Zapatos', { stockOnHand: '4' });
    await sync([
      item(1), item(2, { available: false }), item(3, { stock: '7' }), item(4, { available: null, warnings: ['VARIANT_STOCK_UNKNOWN'] }),
      item(5, { stock: '0', available: false, warnings: ['STOCK_ZERO_UNCERTAIN'] }), item(6, { stock: '0', available: false }),
    ]);
    const { items } = await get('/products');
    expect((items as Json[]).map((p) => [p.sku, p.store?.stock.state ?? null, p.store?.stock.quantity ?? null])).toEqual([
      ['P-1', 'HAY', null], ['P-2', 'NO_HAY', null], ['P-3', 'HAY', '7.0000'], ['P-4', 'SIN_CONFIRMAR', null], ['P-5', 'SIN_CONFIRMAR', null], ['P-6', 'NO_HAY', '0.0000'],
      ['SIN-TIENDA', null, null],
    ]);
    expect(await get(`/products/${items[0].id}`)).toMatchObject({ store: { presence: 'VISIBLE', day: '2026-11-01', stock: { state: 'HAY' } } });
    // Retirado: lo último que se vio ya no dice si hay.
    await sync([item(1)]);
    expect(await get(`/products/${items[2].id}`)).toMatchObject({ store: { presence: 'RETIRADO', stock: { state: 'SIN_CONFIRMAR', quantity: null } } });
  });

  it('lo creado llega al cerebro en su pasada, aunque sean más que un lote', async () => {
    const count = 450;
    await sync(Array.from({ length: count }, (_, i) => item(i + 1)));
    const ledger = app.get(KnowledgeLedger);
    for (let i = 0; i < 6; i++) {
      await ledger.ingestAudit(a);
      expect((await ledger.processPending(a)).failed).toBe(0);
    }
    expect(await owner.knowledgeEvent.count({ where: { tenantId: a, payload: { path: ['entityType'], equals: 'tenant_product' } } })).toBe(count);
    const { tenantProductId } = await inStore(450);
    expect(await owner.knowledgeNode.findMany({ where: { tenantId: a, type: 'PRODUCT', key: `propio:${tenantProductId}` } })).toMatchObject([{ label: expect.stringContaining('Artículo 450') }]);
  }, 120_000);

  it('una lectura de 2.000 artículos cabe en una transacción', async () => {
    const count = 2000;
    await owner.tenantProduct.createMany({ data: Array.from({ length: count }, (_, i) => ({ tenantId: a, sku: `MIO-${i}`, name: `Tóner negro compatible con HP ${i + 5000}X` })) });
    const items = Array.from({ length: count }, (_, i) => item(i + 1, { name: `Toner compatible HP CF${i + 1000}A negro` }));
    const { finish } = Object.getPrototypeOf(workers.get((await import('../src/modules/store/store-sync.service.js')).StoreSyncService, { strict: false })) as Json;
    const times: number[] = [];
    const service = workers.get((await import('../src/modules/store/store-sync.service.js')).StoreSyncService, { strict: false }) as unknown as Json;
    service.finish = async function (...args: unknown[]) {
      const start = performance.now();
      await finish.apply(service, args);
      times.push(Math.round(performance.now() - start));
    };
    try {
      const start = performance.now();
      await sync(items);
      const total = Math.round(performance.now() - start);
      await sync(items);
      await sync(items.map((i) => ({ ...i, name: `${i.name} nuevo` })));
      process.stdout.write(`[2.000 artículos] lectura entera ${total} ms; cierre: crear ${times[0]} ms, repetir ${times[1]} ms, renombrar ${times[2]} ms\n`);
    } finally {
      delete service.finish;
    }
    expect(await owner.tenantProduct.count({ where: { tenantId: a } })).toBe(2 * count);
    expect(await owner.storeProduct.count({ where: { tenantId: a, tenantProductId: null } })).toBe(0);
    expect(Math.max(...times)).toBeLessThan(5000);
  }, 180_000);
});
