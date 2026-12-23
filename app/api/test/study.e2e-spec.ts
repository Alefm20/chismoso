// Estudio de mercado contra Postgres real y la API completa, conectada como
// chismoso_api: cifras hechas a mano, permisos, aislamiento y repetición del cálculo.
// Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { TenantDb } from '../src/core/prisma/tenant-db.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { fromDay, toDay, todayIn } from '../src/modules/fx/exchange-rate.service.js';
import { seenAt } from '../src/modules/market/offer-price.service.js';
import { DailyStatsService } from '../src/modules/study/daily-stats.service.js';
import { addDays } from '../src/modules/study/study-figures.js';
import { bootApi, createEmptyRole, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { routeAccess } from './helpers/route-access.js';

const TAG = `s11${randomUUID().slice(0, 6)}`;
const TODAY = todayIn('America/Havana');
const ago = (n: number) => addDays(TODAY, -n);
type Body = Record<string, any>;

describe('Estudio de mercado (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let stats: DailyStatsService;
  let A: string;
  let B: string;
  let cookieA: string;
  let cookieB: string;
  let cookieNone: string;
  let panel: string;
  let bateria: string;
  let tienda: string;
  let reportB: string;
  let paneles: string;
  const tenants: string[] = [];
  const emails: string[] = [];

  const call = (path: string, cookie = cookieA) => webClient(app).get(path).set('Cookie', cookie);
  const get = async (path: string, cookie = cookieA): Promise<Body> => (await call(path, cookie).expect(200)).body;

  type Seed = { usd?: string | null; competitorId?: string; seen?: string; first?: string; past?: [string, string][]; rate?: object } & Record<string, unknown>;
  async function offer(tenantId: string, channelId: string, master: string | null, { usd = '100', seen = TODAY, first = ago(32), past = [], rate = {}, ...extra }: Seed) {
    const o = await owner.offer.create({
      data: {
        tenantId, channelId, externalId: randomUUID(), title: `Oferta ${TAG}`, confidence: 'CONFIRMADO',
        firstSeenAt: seenAt(first), lastSeenAt: seenAt(seen), ...(usd ? { currentPrice: usd, currentPriceUsd: usd, currency: 'USD' } : {}), ...extra,
      },
    });
    const rows = past.length > 0 ? past : usd ? [[first, usd]] : [];
    for (const [day, amount] of rows) await owner.offerPriceHistory.create({ data: { tenantId, offerId: o.id, amount, amountUsd: amount, currency: 'USD', date: toDay(day), ...rate } });
    if (master) await owner.offerProductMatch.create({ data: { tenantId, offerId: o.id, masterProductId: master, method: 'MANUAL', status: 'CONFIRMADO', confidence: '1' } });
    return o.id;
  }

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    stats = new DailyStatsService(app.get(TenantDb));
    A = (await createTenant(owner, 'EstudioA')).id;
    B = (await createTenant(owner, 'EstudioB')).id;
    tenants.push(A, B);
    const person = async (tenantId: string, roleId: string) => {
      const m = await createMember(owner, tenantId, roleId);
      emails.push(m.email);
      return sessionCookie(m.id);
    };
    cookieA = await person(A, await templateRoleId(owner, 'dueno'));
    cookieB = await person(B, await templateRoleId(owner, 'dueno'));
    const empty = await createEmptyRole(owner, A);
    cookieNone = await person(A, typeof empty === 'string' ? empty : (empty as { id: string }).id);
    paneles = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } })).id;
    const litio = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/baterias/litio' } })).id;
    panel = (await owner.masterProduct.create({ data: { categoryId: paneles, brand: `${TAG}-Sol`, model: 'P500', attributes: { potencia_w: 500 }, comparableQty: '500' } })).id;
    bateria = (await owner.masterProduct.create({ data: { categoryId: litio, brand: `${TAG}-Bat`, model: 'B5', attributes: { capacidad_kwh: 5, potencia_w: 2500 }, comparableQty: '2500' } })).id;
    const channel = async (tenantId: string) => (await owner.sourceChannel.create({ data: { tenantId, name: 'Clasificados de prueba', type: 'MANUAL', baseUrl: `manual:${randomUUID()}` } })).id;
    const cA = await channel(A);
    const cB = await channel(B);
    tienda = (await owner.competitor.create({ data: { tenantId: A, name: 'Tienda Inventada' } })).id;
    // Panel: 100, 110, 120 y 200 hoy; hace 7 días las cuatro a 100, 100, 100 y 200; hace 30, 80, 100, 100 y 200.
    await offer(A, cA, panel, { usd: '100', competitorId: tienda, past: [[ago(32), '80'], [ago(20), '100']] });
    await offer(A, cA, panel, { usd: '110', competitorId: tienda, past: [[ago(32), '100'], [ago(3), '110']] });
    await offer(A, cA, panel, { usd: '120', past: [[ago(32), '100'], [ago(3), '120']] });
    await offer(A, cA, panel, { usd: '200', seen: ago(5), rate: { rate: '0.0025', rateDate: toDay(ago(33)), rateSeries: 'PRUEBA' } });
    // Fuera de las cifras: dudosa, agotada, sin precio y una solicitud de compra.
    await offer(A, cA, panel, { usd: '1', confidence: 'DUDOSO' });
    await offer(A, cA, panel, { usd: '1', available: false, seen: ago(40), first: ago(50) });
    await offer(A, cA, panel, { usd: null });
    await offer(A, cA, panel, { usd: '1', kind: 'SOLICITUD' });
    // Dos baterías: datos insuficientes. Y una oferta con categoría y sin producto.
    await offer(A, cA, bateria, { usd: '1000' });
    await offer(A, cA, bateria, { usd: '1200' });
    await offer(A, cA, null, { usd: '90', categoryId: paneles });
    // De otra empresa: no debe asomar en A.
    for (const usd of ['5', '5', '5']) await offer(B, cB, panel, { usd });
    reportB = (await owner.marketReport.create({ data: { tenantId: B, title: 'Ajeno', body: 'x', periodFrom: toDay(ago(7)), periodTo: toDay(TODAY), createdBy: 'PERSONA' } })).id;
    // Nuestro precio en la tienda: 121.
    const mine = await owner.tenantProduct.create({ data: { tenantId: A, sku: `${TAG}-1`, name: 'Panel nuestro', masterProductId: panel } });
    const conn = await owner.storeConnection.create({ data: { tenantId: A, baseUrl: 'https://tienda.example' } });
    const sp = await owner.storeProduct.create({ data: { tenantId: A, connectionId: conn.id, externalId: 'product:1', name: 'Panel 500 W', tenantProductId: mine.id } });
    await owner.storeProductSnapshot.create({ data: { tenantId: A, storeProductId: sp.id, day: toDay(TODAY), price: '130', salePrice: '121', currency: 'USD', priceUsd: '130', salePriceUsd: '121', available: true } });
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenants(tenants, emails);
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  it('todas las rutas piden estudio.ver', async () => {
    const routes = routeAccess(app).filter((r) => r.route.includes(' /study'));
    expect(routes.map((r) => r.route).sort()).toEqual(['most-offered', 'overview', 'position/{productId}', 'reports', 'reports/{id}', 'share', 'trends'].map((p) => `GET /study/${p}`));
    expect(new Set(routes.map((r) => r.access))).toEqual(new Set(['estudio.ver']));
    for (const p of ['overview', 'most-offered', 'trends', 'share', `position/${panel}`, 'reports']) {
      expect([p, (await call(`/study/${p}`, cookieNone)).status]).toEqual([p, 403]);
      expect([p, (await webClient(app).get(`/study/${p}`)).status]).toEqual([p, 401]);
    }
  });

  it('lo más ofrecido: mediana hecha a mano, sin las dudosas, y con pocas ofertas no hay cifra', async () => {
    const r = await get('/study/most-offered');
    // Contadas: 4 paneles + 2 baterías + 1 sin producto = 7.
    expect(r).toMatchObject({ basis: 'OFERTADO', day: TODAY, offers: 7, withoutProduct: 1, total: 2 });
    // 100, 110, 120, 200 → mediana 115; entre 500 W, 0,23. Vendedores: la tienda y dos más.
    expect(r.items[0]).toMatchObject({
      rank: 1, product: { id: panel, category: { path: 'energia/paneles' }, market: { key: 'energia' } }, offers: 4, sellers: 3, pct: 57.14, status: 'OK',
      min: '100.0000', median: '115.0000', max: '200.0000', unit: 'USD/W', minUnit: '0.200000', medianUnit: '0.230000', maxUnit: '0.400000', from: ago(5), to: TODAY, rates: { offers: 1, series: ['PRUEBA'], from: ago(33), to: ago(33) },
    });
    expect(r.items[1]).toMatchObject({ rank: 2, offers: 2, status: 'DATOS_INSUFICIENTES', min: null, median: null, max: null, unit: 'USD/kWh', medianUnit: null });
  });

  it('resumen: apartadas por motivo, fuentes y mercados', async () => {
    const r = await get('/study/overview?market=energia');
    expect(r).toMatchObject({ offers: 7, sellers: 6, competitors: 1, products: 2, withoutProduct: 1, withoutCategory: 0, excluded: { dubious: 1, unavailable: 1, withoutPrice: 1, withoutUsd: 0, requests: 1 } });
    expect(r.sources).toEqual([expect.objectContaining({ name: 'Clasificados de prueba', offers: 7, lastSeenOn: TODAY })]);
    expect(r.categories.map((c: Body) => [c.path, c.offers, c.measuredOffers, c.unit, c.status, c.medianUnit])).toEqual([
      ['energia/paneles', 5, 4, 'USD/W', 'OK', '0.230000'],
      ['energia/baterias/litio', 2, 2, 'USD/kWh', 'DATOS_INSUFICIENTES', null],
    ]);
    expect(await get('/study/overview?market=toners')).toMatchObject({ offers: 0, from: null, categories: [] });
  });

  it('reparto por competencia, y quien no tiene competencia aparte', async () => {
    const r = await get(`/study/share?category=${paneles}`);
    // 2 de 5 = 40 %; los otros 3, 60 %.
    expect(r.items).toEqual([{ competitorId: tienda, name: 'Tienda Inventada', offers: 2, products: 1, pct: 40 }]);
    expect(r.unidentified).toEqual({ offers: 3, sellers: 3, pct: 60 });
  });

  it('nuestra posición: 121 frente a 115 es un 5,22 % más caro', async () => {
    const r = await get(`/study/position/${panel}`);
    expect(r.own).toEqual([expect.objectContaining({ priceUsd: '121.0000', priceUnit: '0.242000', diffPct: 5.22, position: 'POR_ENCIMA', cheaperOffers: 3 })]);
    expect(r.market).toMatchObject({ median: '115.0000', excluded: { dubious: 1 } });
    expect((await get(`/study/position/${bateria}`)).own).toEqual([]);
  });

  it('calcular los días dos veces no los duplica; la tendencia compara con 7 y 30 días', async () => {
    const rows = () => owner.marketDailyStat.findMany({ where: { tenantId: A }, orderBy: [{ day: 'asc' }, { offers: 'desc' }, { categoryId: 'asc' }, { masterProductId: 'asc' }, { competitorId: 'asc' }] });
    await stats.rebuild(A);
    const first = await rows();
    expect(first.length).toBeGreaterThan(0);
    expect(fromDay(first.at(-1)!.day)).toBe(ago(1));
    await stats.rebuild(A);
    await Promise.all([stats.rebuild(A), stats.rebuild(A)]);
    const plain = (list: typeof first) => list.map(({ id: _i, createdAt: _c, updatedAt: _u, ...r }) => JSON.stringify(r)).sort();
    expect(plain(await rows())).toEqual(plain(first));

    const r = await get(`/study/trends?productId=${panel}`);
    // Hace 7 días: 100, 100, 100, 200 → 100; hace 30: 80, 100, 100, 200 → 100. Hoy 115: +15 %.
    expect(r.items[0]).toMatchObject({
      median: '115.0000',
      change7: { status: 'OK', day: ago(7), offers: 4, median: '100.0000', pct: 15, direction: 'SUBE' },
      change30: { status: 'OK', day: ago(30), median: '100.0000', pct: 15, direction: 'SUBE' },
    });
    expect(r.items[0].series.at(0).day).toBe(ago(30));
    expect(r.items[0].series.at(-1)).toMatchObject({ day: TODAY, median: '115.0000' });
    const battery = (await get('/study/trends')).items.find((i: Body) => i.product.id === bateria);
    expect(battery.change7).toMatchObject({ status: 'DATOS_INSUFICIENTES', offers: 2, pct: null, direction: null });
  });

  it('una empresa no ve lo de otra', async () => {
    expect((await get('/study/most-offered', cookieB)).items).toEqual([expect.objectContaining({ offers: 3, median: '5.0000' })]);
    expect((await get('/study/overview', cookieB))).toMatchObject({ offers: 3, historyFrom: null });
    expect((await call(`/study/reports/${reportB}`)).status).toBe(404);
    expect((await get('/study/reports')).total).toBe(0);
    expect(await get(`/study/reports/${reportB}`, cookieB)).toMatchObject({ title: 'Ajeno', figures: [], sources: [], market: null });
  });

  it('lo que no existe da 404 y lo mal escrito se rechaza', async () => {
    for (const p of [`position/${randomUUID()}`, 'position/no-es-un-id', `trends?productId=${randomUUID()}`, 'overview?market=nada', `share?category=${randomUUID()}`, `reports/${randomUUID()}`]) expect([p, (await call(`/study/${p}`)).status]).toEqual([p, 404]);
    for (const p of ['share?category=x', 'most-offered?limit=0']) expect((await call(`/study/${p}`)).status).toBeGreaterThanOrEqual(400);
  });

  it.runIf(process.env.DUMP)('ejemplos', async () => {
    const { writeFileSync } = await import('node:fs');
    const out: Body = {};
    for (const p of ['overview', 'most-offered', `trends?productId=${panel}`, 'share', `position/${panel}`]) out[p] = await get(`/study/${p}`);
    writeFileSync(process.env.DUMP!, JSON.stringify(out, null, 1));
  });
});
