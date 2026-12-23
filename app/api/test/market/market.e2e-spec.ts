// Competencias, ofertas e historial contra Postgres real y la API completa,
// conectada como chismoso_api: permisos, contactos cifrados, aislamiento, historial
// de solo añadir, carreras, trabajadores y comparación por producto maestro.
// Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { TenantDb } from '../../src/core/prisma/tenant-db.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { ExchangeRateService, todayIn } from '../../src/modules/fx/exchange-rate.service.js';
import { evaluateConfidence } from '../../src/modules/market/confidence-rules.js';
import { OffersService } from '../../src/modules/market/offers.service.js';
import { OBSERVE_MAX, OfferPriceService, seenAt } from '../../src/modules/market/offer-price.service.js';
import { bootApi, createMember, createTenant, pluginKey, sessionCookie, templateRoleId, webClient } from '../auth/helpers.js';
import { cleanupTenants, createOwnerPrisma, createPg } from '../db/helpers.js';
import { agentSession } from '../helpers/agent-session.js';
import { routeAccess } from '../helpers/route-access.js';

const TAG = `s6a${randomUUID().slice(0, 6)}`;
const PHONE = '5350000246';
const NAME = 'Persona Inventada';
const EMAIL = 'persona@inventada.example';
const PRIVATE = /50000246|5000 0246|Persona Inventada|persona@inventada/;

const ROUTES: Record<string, string> = {
  'GET /competitors': 'competidores.ver',
  'GET /competitors/{id}': 'competidores.ver',
  'POST /competitors': 'competidores.editar',
  'PATCH /competitors/{id}': 'competidores.editar',
  'DELETE /competitors/{id}': 'competidores.editar',
  'GET /competitors/{id}/contacts': 'contactos.ver',
  'POST /competitors/{id}/contacts': 'competidores.editar',
  'PATCH /competitors/{id}/contacts/{contactId}': 'competidores.editar',
  'DELETE /competitors/{id}/contacts/{contactId}': 'competidores.editar',
  'GET /channels': 'canales.ver',
  'POST /channels': 'ofertas.editar',
  'GET /offers': 'ofertas.ver',
  'GET /offers/rules': 'ofertas.ver',
  'PUT /offers/rules': 'empresa.editar',
  'GET /offers/{id}': 'ofertas.ver',
  'GET /offers/{id}/seller': 'contactos.ver',
  'POST /offers': 'ofertas.editar',
  'PATCH /offers/{id}': 'ofertas.editar',
  'DELETE /offers/{id}': 'ofertas.editar',
  'POST /offers/{id}/match': 'ofertas.editar',
  'POST /offers/import/preview': 'ofertas.editar',
  'POST /offers/import/commit': 'ofertas.editar',
  'GET /products/{masterId}/market': 'ofertas.ver',
};

type Body = Record<string, any>;

describe('Mercado (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let db: TenantDb;
  let prices: OfferPriceService;
  const tenants: string[] = [];
  const emails: string[] = [];
  const envBefore = { enc: process.env.CONTACTS_ENC_KEY, hmac: process.env.CONTACTS_HMAC_KEY };
  let A: string;
  let B: string;
  let duenoA: string;
  let comprasA: string;
  let ventasA: string;
  let lecturaA: string;
  let comprasB: string;
  let seriesId: string;
  let master: string;
  let masterNoQty: string;
  let channelA: string;
  let channelB: string;

  const http = () => webClient(app);
  const as = (r: request.Test, cookie: string, tenant = A) => r.set('Cookie', cookie).set('X-Tenant-Id', tenant);
  const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
  const get = async (path: string, cookie = comprasA, tenant = A): Promise<Body> => (await as(http().get(path), cookie, tenant).expect(200)).body;
  const createCompetitor = async (extra: object = {}, cookie = comprasA, tenant = A): Promise<Body> =>
    (await as(http().post('/competitors'), cookie, tenant).send({ name: `Tienda ${TAG} ${randomUUID().slice(0, 4)}`, ...extra }).expect(201)).body;
  const createOffer = async (extra: object = {}, cookie = comprasA, tenant = A): Promise<Body> =>
    (await as(http().post('/offers'), cookie, tenant).send({ channelId: tenant === A ? channelA : channelB, title: `Panel ${TAG} ${randomUUID().slice(0, 4)}`, ...extra }).expect(201)).body;
  /** Oferta puesta por el dueño de la base, como la dejaría un trabajador. */
  const rawOffer = (seen: string, extra: object = {}) =>
    owner.offer.create({ data: { tenantId: A, channelId: channelA, externalId: randomUUID(), title: `Cruda ${TAG}`, firstSeenAt: seenAt(seen), lastSeenAt: seenAt(seen), ...extra } });
  const historyOf = async (offerId: string) =>
    (await owner.offerPriceHistory.findMany({ where: { offerId }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] })).map((h) => `${h.date.toISOString().slice(0, 10)} ${h.amount.toString()}`);
  const confirm = (offerId: string, masterProductId = master) =>
    owner.offerProductMatch.create({ data: { tenantId: A, offerId, masterProductId, method: 'MANUAL', status: 'CONFIRMADO', confidence: '1' } });

  async function member(tenantId: string, role: 'dueno' | 'compras' | 'ventas' | 'solo-lectura') {
    const m = await createMember(owner, tenantId, await templateRoleId(owner, role));
    emails.push(m.email);
    return sessionCookie(m.id);
  }

  beforeAll(async () => {
    // Claves solo de prueba.
    process.env.CONTACTS_ENC_KEY = Buffer.alloc(32, 0x41).toString('base64');
    process.env.CONTACTS_HMAC_KEY = Buffer.alloc(32, 0x42).toString('base64');
    app = await bootApi();
    owner = await createOwnerPrisma();
    db = app.get(TenantDb);
    prices = app.get(OfferPriceService);
    A = (await createTenant(owner, 'MktA')).id;
    B = (await createTenant(owner, 'MktB')).id;
    tenants.push(A, B);
    duenoA = await member(A, 'dueno');
    comprasA = await member(A, 'compras');
    ventasA = await member(A, 'ventas');
    lecturaA = await member(A, 'solo-lectura');
    comprasB = await member(B, 'compras');
    // A usa una serie propia para MERCADO; B no tiene ninguna.
    seriesId = (await owner.exchangeRateSeries.create({ data: { key: `${TAG}-mercado`, name: 'Mercado de prueba' } })).id;
    await owner.exchangeRate.createMany({
      data: [
        { seriesId, from: 'USD', to: 'CUP', rate: '925', date: day('2026-11-01') },
        { seriesId, from: 'USD', to: 'CUP', rate: '1000', date: day('2026-12-01') },
      ],
    });
    await owner.tenantRateUsage.create({ data: { tenantId: A, usage: 'MERCADO', seriesId } });
    const paneles = await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } });
    master = (await owner.masterProduct.create({ data: { categoryId: paneles.id, brand: `${TAG}-Sol`, model: 'P550', attributes: { potencia_w: 550 }, comparableQty: '550' } })).id;
    masterNoQty = (await owner.masterProduct.create({ data: { categoryId: paneles.id, brand: `${TAG}-Sol`, model: 'SinMedida', attributes: {} } })).id;
    channelA = (await as(http().post('/channels'), comprasA).send({ name: 'Anotadas a mano' }).expect(201)).body.id;
    channelB = (await as(http().post('/channels'), comprasB, B).send({ name: 'Anotadas a mano' }).expect(201)).body.id;
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenants(tenants, emails);
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      if (seriesId) {
        await owner.exchangeRate.deleteMany({ where: { seriesId } });
        await owner.exchangeRateSeries.deleteMany({ where: { id: seriesId } });
      }
      await owner.$disconnect();
    }
    await app?.close();
    for (const [key, value] of [['CONTACTS_ENC_KEY', envBefore.enc], ['CONTACTS_HMAC_KEY', envBefore.hmac]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  // ---------- Acceso ----------
  it('cada ruta declara su permiso', () => {
    // /channels/{id} es del módulo de recogida.
    const areas = /^\w+ \/(channels$|(competitors|offers)(\/|$))|\/market$/;
    expect(Object.fromEntries(routeAccess(app).filter((r) => areas.test(r.route)).map((r) => [r.route, r.access]))).toEqual(ROUTES);
  });

  it('sin sesión 401; Solo lectura consulta y no escribe; el plugin no escribe ni lee contactos', async () => {
    const c = await createCompetitor();
    const o = await createOffer();
    const url = (route: string) => route.split(' ')[1].replace('{contactId}', randomUUID()).replace('{masterId}', master).replace('{id}', route.includes('competitors') ? c.id : o.id);
    const call = (route: string) => {
      const verb = route.split(' ')[0].toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
      return http()[verb](url(route));
    };
    // El asistente actúa con la identidad de un Dueño, que en la web sí puede todo.
    const dueno = await owner.membership.findFirstOrThrow({ where: { tenantId: A, role: { key: 'dueno' } } });
    const agent = await agentSession(owner, { id: dueno.userId }, A);
    // La clave del plugin con la cookie de una persona no vale: solo su token.
    expect((await as(call('GET /competitors'), duenoA).set('x-client-key', pluginKey())).status).toBe(401);
    for (const route of Object.keys(ROUTES)) {
      expect({ route, status: (await call(route)).status }).toEqual({ route, status: 401 });
      const blocked = !route.startsWith('GET') || route.endsWith('/contacts') || route.endsWith('/seller');
      const reader = await as(call(route), lecturaA);
      expect({ route, status: reader.status }).toEqual({ route, status: blocked ? 403 : 200 });
      const plugin = await call(route).set(agent.headers);
      expect({ route, status: plugin.status }).toEqual({ route, status: blocked ? 403 : 200 });
    }
  });

  it('un id de otra empresa da 404 en todas las rutas, y no sirve para enlazar', async () => {
    const c = await createCompetitor({}, comprasB, B);
    const o = await createOffer({ price: '5', currency: 'USD' }, comprasB, B);
    const contact = (await as(http().post(`/competitors/${c.id}/contacts`), comprasB, B).send({ phone: PHONE }).expect(201)).body;
    const mine = await createCompetitor();
    for (const r of [
      http().get(`/competitors/${c.id}`), http().patch(`/competitors/${c.id}`).send({ name: 'x' }), http().delete(`/competitors/${c.id}`),
      http().get(`/competitors/${c.id}/contacts`), http().post(`/competitors/${c.id}/contacts`).send({ name: 'x' }),
      http().patch(`/competitors/${c.id}/contacts/${contact.id}`).send({ name: 'x' }), http().delete(`/competitors/${c.id}/contacts/${contact.id}`),
      // Con una competencia propia delante tampoco se llega al contacto ajeno.
      http().patch(`/competitors/${mine.id}/contacts/${contact.id}`).send({ name: 'x' }), http().delete(`/competitors/${mine.id}/contacts/${contact.id}`),
      http().get(`/offers/${o.id}`), http().patch(`/offers/${o.id}`).send({ note: 'x' }), http().patch(`/offers/${o.id}`).send({ archived: false }), http().delete(`/offers/${o.id}`), http().get(`/offers/${o.id}/seller`),
      http().get(`/products/${randomUUID()}/market`), http().get('/offers/no-es-un-id'),
    ]) {
      const res = await as(r, comprasA);
      expect({ url: res.request.url, status: res.status, code: res.body.error?.code }).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    }
    expect((await as(http().post('/offers'), comprasA).send({ channelId: channelB, title: 'x' }).expect(422)).body.error.code).toBe('CHANNEL_INVALID');
    expect((await as(http().post('/offers'), comprasA).send({ channelId: channelA, competitorId: c.id, title: 'x' }).expect(422)).body.error.code).toBe('COMPETITOR_INVALID');
    expect((await as(http().post('/channels'), comprasA).send({ name: 'x', competitorId: c.id }).expect(422)).body.error.code).toBe('COMPETITOR_INVALID');
    for (const path of ['/competitors?pageSize=100', '/offers?pageSize=100', '/channels']) {
      const text = JSON.stringify(await get(path));
      for (const id of [c.id, o.id, channelB]) expect(text).not.toContain(id);
    }
    await expect(db.run(A, (tx) => prices.observe(tx, { id: o.id }, { amount: '1', currency: 'USD', date: '2026-12-01' }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await historyOf(o.id)).toHaveLength(1);
  });

  // ---------- Competencias ----------
  it('ficha con web, categorías, salud y última lectura; historial de cambios; archivar y recuperar', async () => {
    const c = await createCompetitor({ website: 'https://tienda.example/', categories: ['Paneles'], brands: ['Sol'], channels: ['Web'], province: 'La Habana' });
    expect(c).toMatchObject({ website: 'https://tienda.example/', categories: ['Paneles'], health: null, sources: [], lastReadAt: null, offerCount: 0, contactCount: 0 });
    const source = await owner.sourceChannel.create({ data: { tenantId: A, competitorId: c.id, name: 'Web', baseUrl: `https://${TAG}.example`, type: 'COMPETIDOR', status: 'ACTIVO', health: 'DEGRADADO' } });
    const run = (status: 'COMPLETADA' | 'FALLIDA', endedAt: string) => ({ tenantId: A, channelId: source.id, status, startedAt: new Date(endedAt), endedAt: new Date(endedAt) });
    await owner.scrapeRun.createMany({ data: [run('COMPLETADA', '2026-12-01T10:00:00Z'), run('COMPLETADA', '2026-12-02T10:00:00Z'), run('FALLIDA', '2026-12-03T10:00:00Z')] });
    await as(http().patch(`/competitors/${c.id}`), comprasA).send({ warranty: '1 año' }).expect(200);
    const detail = await get(`/competitors/${c.id}`, ventasA);
    // Una lectura fallida no cuenta como última lectura.
    expect(detail).toMatchObject({ warranty: '1 año', lastReadAt: '2026-12-02T10:00:00.000Z', sources: [{ id: source.id, health: 'DEGRADADO', lastReadAt: '2026-12-02T10:00:00.000Z' }] });
    expect(detail.history.map((h: Body) => h.action)).toEqual(['competidores.editar', 'competidores.crear']);
    const ids = async (q: string) => ((await get(`/competitors?pageSize=100&${q}`, ventasA)).items as Body[]).map((x) => x.id);
    for (const q of ['brand=Sol', 'category=Paneles', 'province=la%20habana', `q=${encodeURIComponent(c.name)}`]) expect(await ids(q)).toContain(c.id);
    expect(await ids('q=%25')).toEqual([]);
    await as(http().delete(`/competitors/${c.id}`), comprasA).expect(200);
    expect(await ids('brand=Sol')).not.toContain(c.id);
    expect(await ids('archived=true')).toContain(c.id);
    await as(http().patch(`/competitors/${c.id}`), comprasA).send({ warranty: 'x' }).expect(404);
    expect((await as(http().patch(`/competitors/${c.id}`), comprasA).send({ archived: false }).expect(200)).body.archivedAt).toBeNull();
  });

  it('la salud no la pone una persona, y las direcciones solo pueden ser http o https', async () => {
    await as(http().post('/competitors'), comprasA).send({ name: 'x', health: 'OK' }).expect(422);
    const c = await createCompetitor();
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ftp://a.example', '//a.example', 'https://u:clave@a.example', 'https://a.example/con espacio', `https://a.example/${'x'.repeat(2000)}`, 'http:/a.example']) {
      expect((await as(http().patch(`/competitors/${c.id}`), comprasA).send({ website: url })).status, url).toBe(422);
      expect((await as(http().post('/offers'), comprasA).send({ channelId: channelA, title: 'x', url })).status, url).toBe(422);
      expect((await as(http().post('/channels'), comprasA).send({ name: 'x', baseUrl: url })).status, url).toBe(422);
    }
    // Lo que otro proceso haya guardado mal no sale como enlace.
    const o = await rawOffer('2026-12-01', { url: 'javascript:alert(1)' });
    expect((await get(`/offers/${o.id}`)).url).toBeNull();
  });

  // ---------- Contactos ----------
  it('contactos: cifrados en la base; solo salen por su ruta, con contactos.ver y dejando auditoría', async () => {
    const c = await createCompetitor();
    const created = await as(http().post(`/competitors/${c.id}/contacts`), comprasA).send({ name: NAME, phone: PHONE, email: EMAIL }).expect(201);
    expect(created.body).toMatchObject({ hasName: true, hasPhone: true, hasEmail: true });
    const patched = await as(http().patch(`/competitors/${c.id}/contacts/${created.body.id}`), comprasA).send({ email: null }).expect(200);
    expect(patched.body).toMatchObject({ hasName: true, hasPhone: true, hasEmail: false });
    const o = await createOffer({ competitorId: c.id, sellerName: NAME, sellerPhone: '+53 5000 0246', price: '10', currency: 'USD' });
    expect(o).toMatchObject({ hasSellerName: true, hasSellerPhone: true });
    await confirm(o.id);

    const pg = await createPg('owner');
    try {
      const contact = (await pg.query('SELECT * FROM competitor_contact WHERE competitor_id = $1', [c.id])).rows[0];
      const offer = (await pg.query('SELECT * FROM offer WHERE id = $1', [o.id])).rows[0];
      expect(offer.seller_name).toBeNull();
      expect(offer.phone_hash).toBe(contact.phone_hash);
      for (const row of [contact, offer]) {
        for (const v of Object.values(row)) expect(Buffer.isBuffer(v) ? v.toString('utf8') : JSON.stringify(v ?? null)).not.toMatch(PRIVATE);
      }
    } finally {
      await pg.end();
    }

    // Ni en respuestas, ni en búsquedas, ni en errores, ni en la auditoría.
    const seen: unknown[] = [created.body, patched.body, o];
    for (const path of ['/competitors?pageSize=100', `/competitors/${c.id}`, '/offers?pageSize=100', `/offers/${o.id}`, `/products/${master}/market`, '/channels']) seen.push(await get(path, duenoA));
    seen.push((await as(http().post(`/competitors/${c.id}/contacts`), comprasA).send({ name: NAME, phone: `${PHONE} ext`, email: 'persona@inventada' }).expect(422)).body);
    seen.push((await as(http().post('/offers'), comprasA).send({ channelId: channelA, title: '', sellerName: NAME, sellerPhone: `${PHONE}x` }).expect(422)).body);
    expect((await get(`/offers?q=${encodeURIComponent(NAME)}`)).total).toBe(0);
    expect((await get(`/competitors?q=${PHONE}`)).total).toBe(0);
    seen.push(await owner.auditEvent.findMany({ where: { tenantId: A } }));
    expect(JSON.stringify(seen)).not.toMatch(PRIVATE);

    const reads = () => owner.auditEvent.findMany({ where: { tenantId: A, action: 'contactos.leer' }, orderBy: { occurredAt: 'asc' } });
    for (const cookie of [ventasA, lecturaA]) {
      await as(http().get(`/competitors/${c.id}/contacts`), cookie).expect(403);
      await as(http().get(`/offers/${o.id}/seller`), cookie).expect(403);
    }
    expect(await reads()).toHaveLength(0);
    expect(await get(`/competitors/${c.id}/contacts`)).toMatchObject([{ name: NAME, phone: PHONE, email: null }]);
    expect(await get(`/offers/${o.id}/seller`)).toEqual({ offerId: o.id, sellerName: NAME, phone: '+53 5000 0246' });
    const events = await reads();
    expect(events).toMatchObject([
      { actorType: 'PERSON', origin: 'WEB', entityType: 'competitor', entityId: c.id },
      { actorType: 'PERSON', origin: 'WEB', entityType: 'offer', entityId: o.id },
    ]);
    expect(events.every((e) => e.userId !== null)).toBe(true);
    expect(JSON.stringify(events)).not.toMatch(PRIVATE);

    await as(http().patch(`/competitors/${c.id}/contacts/${created.body.id}`), comprasA).send({ name: null, phone: null }).expect(422);
    // Ni se llega a él desde la ficha de otra competencia de la misma empresa.
    const other = await createCompetitor();
    await as(http().patch(`/competitors/${other.id}/contacts/${created.body.id}`), comprasA).send({ name: 'x' }).expect(404);
    await as(http().delete(`/competitors/${other.id}/contacts/${created.body.id}`), comprasA).expect(404);
    await as(http().delete(`/competitors/${c.id}/contacts/${created.body.id}`), comprasA).expect(200);
    expect(await get(`/competitors/${c.id}/contacts`)).toEqual([]);
  });

  it('teléfonos en textos libres: se tapan al guardar y no llegan a la base, la respuesta, los errores ni la auditoría', async () => {
    const dirty = (what: string) => `${what} llamar 5000 0246`;
    const clean = (what: string) => `${what} llamar [teléfono]`;
    const c = await createCompetitor({
      name: dirty('Tienda'), province: dirty('Habana'), channels: [dirty('Web')], categories: [dirty('Paneles')], brands: [dirty('Sol')],
      payment: dirty('Efectivo'), delivery: dirty('A domicilio'), warranty: dirty('1 año'),
    });
    expect(c).toMatchObject({
      name: clean('Tienda'), province: clean('Habana'), channels: [clean('Web')], categories: [clean('Paneles')], brands: [clean('Sol')],
      payment: clean('Efectivo'), delivery: clean('A domicilio'), warranty: clean('1 año'),
    });
    expect((await as(http().patch(`/competitors/${c.id}`), comprasA).send({ payment: dirty('Zelle') }).expect(200)).body.payment).toBe(clean('Zelle'));
    const channel = (await as(http().post('/channels'), comprasA).send({ name: dirty('Revista') }).expect(201)).body;
    expect(channel.name).toBe(clean('Revista'));
    const o = await createOffer({
      title: dirty('Panel 550 W'), note: dirty('TN-1060'), province: dirty('Habana'), condition: dirty('Nuevo'), brand: dirty('Sol'), sku: '+53 5000 0246', externalId: PHONE,
    });
    expect(o).toMatchObject({ title: clean('Panel 550 W'), note: clean('TN-1060'), province: clean('Habana'), condition: clean('Nuevo'), brand: clean('Sol'), sku: '[teléfono]' });
    expect(o.externalId).toMatch(/^tel:[0-9a-f]{64}$/);
    expect((await as(http().patch(`/offers/${o.id}`), comprasA).send({ note: dirty('CF283A') }).expect(200)).body.note).toBe(clean('CF283A'));
    // Sigue identificando la oferta, escrito de otra forma.
    const seen: unknown[] = [c, channel, o];
    const dup = await as(http().post('/offers'), comprasA).send({ channelId: channelA, title: 'x', externalId: '+53 5000 0246' }).expect(409);
    expect(dup.body.error.code).toBe('OFFER_EXISTS');
    seen.push(dup.body);
    for (const url of ['https://wa.me/5350000246', 'https://api.whatsapp.com/send?phone=5350000246', 'https://t.me/+5350000246', 'tel:+5350000246']) {
      for (const r of [http().post('/offers').send({ channelId: channelA, title: 'x', url }), http().patch(`/competitors/${c.id}`).send({ website: url }), http().post('/channels').send({ name: 'x', baseUrl: url })]) {
        seen.push((await as(r, comprasA).expect(422)).body);
      }
    }
    expect((await createOffer({ sku: '53000246', url: 'https://tienda.example/panel-53000246.html' }))).toMatchObject({ sku: '53000246', url: 'https://tienda.example/panel-53000246.html' });
    seen.push(await owner.auditEvent.findMany({ where: { tenantId: A } }), await owner.offer.findUnique({ where: { id: o.id } }), await owner.competitor.findUnique({ where: { id: c.id } }), await owner.sourceChannel.findUnique({ where: { id: channel.id } }));
    expect(JSON.stringify(seen)).not.toMatch(/50000246|5000 0246/);
  });

  // ---------- Ofertas e historial ----------
  it('alta y cambios de precio: importes como texto, USD del día con su tasa, fecha y serie, y auditoría', async () => {
    const o = await createOffer({ price: '11100', currency: 'cup', date: '2026-11-22', brand: 'Sol', sku: 'S-1' });
    expect(o).toMatchObject({ price: '11100.0000', currency: 'CUP', priceUsd: '12.0000', usdMissing: false, confidence: 'RUMOR', brand: 'Sol', sku: 'S-1', kind: 'OFERTA' });
    expect(o.history).toEqual([
      { date: '2026-11-22', amount: '11100.0000', currency: 'CUP', amountUsd: '12.0000', rate: '0.0010810811', rateDate: '2026-11-01', rateSeries: `${TAG}-mercado`, usdMissing: false },
    ]);
    const next = await as(http().patch(`/offers/${o.id}`), comprasA).send({ price: '12000', date: '2026-12-02' }).expect(200);
    expect(next.body).toMatchObject({ price: '12000.0000', priceUsd: '12.0000' });
    expect(next.body.history.map((h: Body) => [h.amount, h.rateDate])).toEqual([['11100.0000', '2026-11-01'], ['12000.0000', '2026-12-01']]);
    const late = await as(http().patch(`/offers/${o.id}`), comprasA).send({ price: '9250', date: '2026-11-25' }).expect(200);
    expect(late.body).toMatchObject({ price: '12000.0000' });
    expect(late.body.history).toHaveLength(3);
    const events = await owner.auditEvent.findMany({ where: { tenantId: A, entityId: o.id }, orderBy: { occurredAt: 'asc' } });
    expect(events.map((e) => e.action)).toEqual(['ofertas.crear', 'ofertas.editar', 'ofertas.editar']);
    expect(events[1].before).toMatchObject({ price: '11100.0000' });
    expect(events[1].after).toMatchObject({ price: '12000.0000' });
  });

  it('PATCH: una persona corrige un precio y vuelve al anterior el mismo día', async () => {
    const o = await createOffer({ price: '100', currency: 'USD' });
    const patch = async (body: object) => (await as(http().patch(`/offers/${o.id}`), comprasA).send(body).expect(200)).body as Body;
    expect((await patch({ price: '1200' })).price).toBe('1200.0000');
    const [a, b] = await Promise.all([patch({ price: '100' }), patch({ price: '100' })]);
    expect([a.price, b.price]).toEqual(['100.0000', '100.0000']);
    expect((await patch({ price: '100', currency: 'CUP' })).currency).toBe('CUP');
    expect((await patch({ price: '100', currency: 'USD' })).currency).toBe('USD');
    expect((await historyOf(o.id)).map((h) => h.split(' ')[1])).toEqual(['100', '1200', '100', '100', '100']);
  });

  it('PATCH dice qué pasó con el precio: con fecha atrasada, el vigente no cambió', async () => {
    const o = await createOffer({ price: '100', currency: 'USD', date: '2026-12-10' });
    const patch = async (body: object) => (await as(http().patch(`/offers/${o.id}`), comprasA).send(body).expect(200)).body as Body;
    expect(await patch({ price: '90', date: '2026-12-05' })).toMatchObject({ price: '100.0000', priceUpdate: { late: true, currentChanged: false } });
    expect(await patch({ price: '95', date: '2026-12-11' })).toMatchObject({ price: '95.0000', priceUpdate: { late: false, currentChanged: true } });
    expect(await patch({ price: '95', date: '2026-12-11' })).toMatchObject({ priceUpdate: { late: false, currentChanged: false } });
    expect(await patch({ note: 'sin precio' })).toMatchObject({ priceUpdate: null });
  });

  it('PATCH con precio y sin moneda usa la que haya al tocarle el turno, no la que leyó antes de esperar', async () => {
    const o = await createOffer({ price: '100', currency: 'USD', date: '2026-12-10' });
    const pg = await createPg('owner');
    try {
      await pg.query('BEGIN');
      await pg.query("UPDATE offer SET currency = 'CUP', current_price = 90000 WHERE id = $1", [o.id]);
      const waiting = as(http().patch(`/offers/${o.id}`), comprasA).send({ price: '95000', date: '2026-12-11' }).then((r) => r);
      const blocked = async () => Number((await owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0].n);
      for (let i = 0; i < 200 && (await blocked()) === 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect(await blocked()).toBe(1);
      await pg.query('COMMIT');
      const res = await waiting;
      expect(res.body).toMatchObject({ price: '95000.0000', currency: 'CUP' });
      const event = await owner.auditEvent.findFirstOrThrow({ where: { entityId: o.id, action: 'ofertas.editar' } });
      expect(event.before).toMatchObject({ price: '90000.0000', currency: 'CUP' });
    } finally {
      await pg.end();
    }
  });

  it('rechaza precios que no son texto decimal, cero, sin moneda o con fecha futura', async () => {
    const post = (body: object) => as(http().post('/offers'), comprasA).send({ channelId: channelA, title: 'x', ...body });
    const before = await owner.offer.count({ where: { tenantId: A } });
    for (const body of [{ price: 12.5, currency: 'USD' }, { price: '1e3', currency: 'USD' }, { price: '0', currency: 'USD' }, { price: '1.23456', currency: 'USD' }, { price: '123456789012345', currency: 'USD' }, { price: '5' }, { price: '5', currency: 'USD', date: '2062-01-01' }, { price: '5', currency: 'USD', date: '2026-02-30' }]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(await owner.offer.count({ where: { tenantId: A } })).toBe(before);
    const o = await createOffer();
    expect(o).toMatchObject({ price: null, confidence: 'DUDOSO', history: [] });
    await as(http().patch(`/offers/${o.id}`), comprasA).send({ date: '2026-12-01' }).expect(422);
    await as(http().patch(`/offers/${o.id}`), comprasA).send({ price: '5' }).expect(422);
  });

  it('un precio de reclamo de un particular se rechaza al crear y al corregir; el de una tienda vale', async () => {
    const post = (body: object) => as(http().post('/offers'), comprasA).send({ channelId: channelA, title: `Anuncio ${TAG}`, ...body });
    for (const [price, currency] of [['1', 'USD'], ['1', 'CUP'], ['0.5', 'EUR'], ['1.0000', 'MLC']]) {
      const res = await post({ price, currency });
      expect([res.status, res.body.code ?? res.body.error?.code], `${price} ${currency}`).toEqual([422, 'OFFER_PRICE_BAIT']);
    }
    const o = await createOffer({ price: '20', currency: 'USD' });
    await as(http().patch(`/offers/${o.id}`), comprasA).send({ price: '1', currency: 'USD' }).expect(422);
    expect(await get(`/offers/${o.id}`)).toMatchObject({ price: '20.0000', history: [expect.anything()] });
    await post({ price: '1.01', currency: 'USD' }).expect(201);
    await post({ price: '1', currency: 'USD', competitorId: (await createCompetitor()).id }).expect(201);
  });

  it('sin serie MERCADO se guarda sin USD y marcado; un precio en USD no la necesita', async () => {
    const cup = await createOffer({ price: '11100', currency: 'CUP' }, comprasB, B);
    expect(cup).toMatchObject({ price: '11100.0000', priceUsd: null, usdMissing: true });
    expect(cup.history[0]).toMatchObject({ amountUsd: null, rate: null, rateDate: null, rateSeries: null, usdMissing: true });
    expect(await createOffer({ price: '7.5', currency: 'USD' }, comprasB, B)).toMatchObject({ priceUsd: '7.5000', usdMissing: false });
  });

  it('el USD es el mismo que da convert, directa o inversa', async () => {
    await owner.exchangeRate.create({ data: { seriesId, from: 'EUR', to: 'USD', rate: '1.1234', date: day('2026-11-01') } });
    await owner.exchangeRate.create({ data: { seriesId, from: 'USD', to: 'MLC', rate: '0.8437', date: day('2026-11-01') } });
    const fx = app.get(ExchangeRateService);
    for (const currency of ['EUR', 'MLC', 'CUP']) {
      for (const amount of ['0.9999', '123456.7891', '98765432.1234', '99999999999.9999']) {
        const o = await rawOffer('2026-12-05');
        const expected = await db.run(A, async (tx) => {
          await prices.observe(tx, o, { amount, currency, date: '2026-12-05' });
          return fx.convert({ amount, from: currency, to: 'USD', date: '2026-12-05', usage: 'MERCADO' }, tx);
        });
        const h = await owner.offerPriceHistory.findFirstOrThrow({ where: { offerId: o.id } });
        expect(h.amountUsd?.toFixed(4) ?? '0.0000').toBe(expected.amount);
        if (h.rate) expect(h.rate.toFixed(10)).toBe(Number(expected.rate).toFixed(10));
      }
    }
  });

  it('dos observaciones a la vez no se pisan: la repetida entra una vez y manda la más reciente', async () => {
    const o = await rawOffer('2026-11-20');
    const observe = (amount: string, date: string) => db.run(A, (tx) => prices.observe(tx, o, { amount, currency: 'USD', date }));
    await Promise.all([observe('20', '2026-12-02'), observe('10', '2026-12-01'), observe('20', '2026-12-02'), observe('10', '2026-12-01'), observe('30', '2026-12-03')]);
    const rows = await historyOf(o.id);
    expect(rows.filter((r) => r === '2026-12-03 30')).toHaveLength(1);
    // Según el orden de llegada puede haber una fila de confirmación, nunca una repetida.
    expect(new Set(rows).size).toBe(rows.length);
    expect(rows.at(-1)).toBe('2026-12-03 30');
    expect(await get(`/offers/${o.id}`)).toMatchObject({ price: '30.0000' });
  });

  it('el historial no se corrige ni se borra, ni siquiera con el rol de la API', async () => {
    const o = await createOffer({ price: '10', currency: 'USD' });
    for (const sql of ['UPDATE offer_price_history SET amount = 1 WHERE offer_id = $1::uuid', 'DELETE FROM offer_price_history WHERE offer_id = $1::uuid']) {
      await expect(db.run(A, (tx) => tx.$executeRawUnsafe(sql, o.id))).rejects.toThrow();
    }
    expect(await historyOf(o.id)).toHaveLength(1);
  });

  it('un trabajador observa un lote entero dentro de una transacción, con su auditoría; repetirlo no añade nada', async () => {
    const run = await owner.scrapeRun.create({ data: { tenantId: A, channelId: channelA } });
    const ids = Array.from({ length: OBSERVE_MAX }, () => randomUUID());
    await owner.offer.createMany({ data: ids.map((id) => ({ id, tenantId: A, channelId: channelA, externalId: id, title: `Lote ${TAG}`, firstSeenAt: seenAt('2026-12-05'), lastSeenAt: seenAt('2026-12-05') })) });
    const observe = (date: string) => {
      const items = ids.map((id, i) => ({ offer: { id }, obs: { amount: String(1000 + i), currency: 'CUP', date, runId: run.id } }));
      return db.run(A, (tx) => prices.observeMany(tx, items));
    };
    const started = Date.now();
    expect((await observe('2026-12-05')).filter((r) => r.added)).toHaveLength(OBSERVE_MAX);
    const ms = Date.now() - started;
    console.info(`observeMany: ${OBSERVE_MAX} observaciones en ${ms} ms`);
    expect(ms).toBeLessThan(5000);
    expect((await observe('2026-12-05')).filter((r) => r.added || r.changed)).toHaveLength(0);
    expect((await observe('2026-12-06')).filter((r) => r.added)).toHaveLength(0);
    expect(await owner.offerPriceHistory.count({ where: { runId: run.id, amountUsd: { not: null } } })).toBe(OBSERVE_MAX);
    const events = await owner.auditEvent.findMany({ where: { tenantId: A, entityId: run.id } });
    expect(events).toMatchObject([{ actorType: 'SYSTEM', origin: 'SISTEMA', userId: null, entityType: 'scrape_run', action: 'ofertas.precios.registrar', after: { observaciones: OBSERVE_MAX, filas: OBSERVE_MAX } }]);
    const seen = await owner.offer.findUniqueOrThrow({ where: { id: ids[0] } });
    expect(seen).toMatchObject({ available: true, absentDays: 0 });
    expect(todayIn('America/Havana', seen.lastSeenAt)).toBe('2026-12-06');
  });

  it('lista con filtros: categoría y mercado, competencia, canal, texto y días en hora de Cuba', async () => {
    const c = await createCompetitor();
    const word = `filtro${randomUUID().slice(0, 6)}`;
    const o = await createOffer({ title: `100% ${word} Panel`, competitorId: c.id, price: '10', currency: 'USD', date: '2026-12-04' });
    // Vista a las 21:00 del día 4 en Cuba: en UTC ya es día 5.
    await owner.offer.update({ where: { id: o.id }, data: { lastSeenAt: new Date('2026-12-05T02:00:00Z') } });
    const total = async (q: string) => (await get(`/offers?q=${word}&${q}`)).total as number;
    expect(await total('from=2026-12-04&to=2026-12-04')).toBe(1);
    expect(await total('from=2026-12-05')).toBe(0);
    expect(await total(`competitor=${c.id}&channel=${channelA}&confidence=RUMOR&available=true&kind=OFERTA`)).toBe(1);
    expect(await total(`competitor=${randomUUID()}`)).toBe(0);
    expect(await total('market=energia')).toBe(0);
    const paneles = await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } });
    await owner.offer.update({ where: { id: o.id }, data: { categoryId: paneles.id } });
    expect(await total('market=energia')).toBe(1);
    expect(await total(`category=${paneles.id}`)).toBe(1);
    expect(await total('market=toners')).toBe(0);
    await confirm(o.id);
    expect(await total(`category=${paneles.id}`)).toBe(1);
    await as(http().get('/offers?channel=x'), comprasA).expect(422);
    await as(http().get('/offers?from=2026-02-30'), comprasA).expect(422);
  });

  it('confianza: fuera de la mediana entra DUDOSO; la regla es de cada empresa y cambia con empresa.editar', async () => {
    const title = `Mediana ${TAG}`;
    const create = (price: string) => createOffer({ title, price, currency: 'USD' });
    for (const p of ['10', '11', '12']) expect((await create(p)).confidence).toBe('RUMOR');
    expect((await create('31')).confidence).toBe('DUDOSO');
    await as(http().put('/offers/rules'), comprasA).send({ confidence: { outlierPct: 400 } }).expect(403);
    const rules = await as(http().put('/offers/rules'), duenoA).send({ confidence: { outlierPct: 400 } }).expect(200);
    expect(rules.body.confidence).toMatchObject({ outlierPct: 400, minPeers: 3 });
    expect((await create('32')).confidence).toBe('RUMOR');
    expect((await get('/offers/rules', comprasB, B)).confidence.outlierPct).toBe(40);
    // Una solicitud de compra no cuenta como precio ofrecido.
    expect((await createOffer({ title, price: '1', currency: 'USD', kind: 'SOLICITUD' })).kind).toBe('SOLICITUD');
  });

  it('confianza de 500 ofertas en unas pocas consultas, con el mismo resultado que una a una', async () => {
    const offers = app.get(OffersService);
    const rules = { ...(await db.run(B, (tx) => offers.settings(tx, B))).confidence, outlierPct: 40 };
    const title = (i: number) => (i % 5 === 0 ? `Común ${TAG}` : i % 5 === 1 ? `COMÚN ${TAG}` : `Título 100%_${i % 50} ${TAG}`);
    const rows = Array.from({ length: OBSERVE_MAX }, (_, i) => ({
      id: randomUUID(), tenantId: B, channelId: channelB, externalId: randomUUID(), title: title(i),
      ...(i % 7 === 0 ? {} : { currentPrice: String(10 + (i % 11)), currentPriceUsd: String(i % 13 === 0 ? 90 : 10 + (i % 11)), currency: 'USD' }),
      available: i % 17 !== 0, kind: i % 19 === 0 ? ('SOLICITUD' as const) : ('OFERTA' as const), lastSeenAt: new Date(Date.UTC(2026, 10, 1, 0, i)),
    }));
    await owner.offer.createMany({ data: rows });
    // Unas cuantas, de títulos distintos, son el mismo producto.
    await owner.offerProductMatch.createMany({
      data: rows.filter((_, i) => i % 9 === 0).map((o, i) => ({ tenantId: B, offerId: o.id, masterProductId: masterNoQty, method: 'MANUAL' as const, status: i % 4 ? ('CONFIRMADO' as const) : ('PENDIENTE' as const), confidence: '1' })),
    });
    const ids: string[] = rows.map((r) => r.id);

    // Referencia: la regla calculada aquí, oferta a oferta, desde los datos.
    const stored = await owner.offer.findMany({ where: { tenantId: B, archivedAt: null }, include: { channel: true, matches: { where: { status: 'CONFIRMADO' } } }, orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }] });
    const expected = new Map(
      stored.filter((o) => ids.includes(o.id)).map((o) => {
        const master = o.matches[0]?.masterProductId;
        const peersUsd = stored
          .filter((p) => p.id !== o.id && p.kind === 'OFERTA' && p.available && p.currentPriceUsd && (p.title.toLowerCase() === o.title.toLowerCase() || (master && p.matches[0]?.masterProductId === master)))
          .slice(0, 500)
          .map((p) => p.currentPriceUsd!.toFixed(4));
        return [o.id, evaluateConfidence({ amountUsd: o.currentPriceUsd?.toFixed(4) ?? null, hasPrice: o.currentPrice !== null, channelType: o.channel.type, url: o.url, peersUsd }, rules)] as const;
      }),
    );

    let queries = 0;
    const started = Date.now();
    const result = await db.run(B, (tx) => {
      const count = <T extends object>(target: T): T =>
        new Proxy(target, {
          get(t, key) {
            const value = Reflect.get(t, key) as unknown;
            if (typeof value === 'function') return (...args: unknown[]) => (queries++, (value as (...a: unknown[]) => unknown).apply(t, args));
            return value !== null && typeof value === 'object' ? count(value) : value;
          },
        });
      return offers.applyConfidenceMany(count(tx), ids, rules);
    });
    const ms = Date.now() - started;
    console.info(`applyConfidenceMany: ${ids.length} ofertas en ${ms} ms y ${queries} consultas`);
    expect(queries).toBeLessThanOrEqual(10);
    expect(ms).toBeLessThan(5000);
    expect(Object.fromEntries(result)).toEqual(Object.fromEntries(expected));
    expect(new Set([...expected.values()].map((r) => r.rule))).toEqual(new Set(['sin_precio', 'fuera_de_mediana', 'por_defecto']));
    const after = await owner.offer.findMany({ where: { id: { in: ids } }, select: { id: true, confidence: true } });
    expect(Object.fromEntries(after.map((o) => [o.id, o.confidence]))).toEqual(Object.fromEntries([...expected].map(([id, r]) => [id, r.confidence])));
    expect(await db.run(B, (tx) => offers.applyConfidence(tx, ids[1], rules))).toEqual(expected.get(ids[1]));
    await expect(db.run(A, (tx) => offers.applyConfidenceMany(tx, [ids[0]], rules))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  // ---------- Comparación ----------
  it('GET /products/:masterId/market: una batería se compara por kWh, no por W; sin capacidad, no hay precio por medida', async () => {
    const { id: categoryId } = await owner.category.findUniqueOrThrow({ where: { path: 'energia/baterias/litio' } });
    const battery = (model: string, attributes: object) => owner.masterProduct.create({ data: { categoryId, brand: `${TAG}-Bat`, model, attributes, comparableQty: '2500' } });
    const known = await battery('B5', { capacidad_kwh: 5, potencia_w: 2500 });
    const unknown = await battery('B?', { potencia_w: 2500 });
    const seller = await createCompetitor();
    for (const m of [known, unknown]) await confirm((await createOffer({ competitorId: seller.id, price: '1000', currency: 'USD', date: '2026-12-02' })).id, m.id);
    const res = await get(`/products/${known.id}/market`);
    expect(res.product).toMatchObject({ comparableQty: '5.0000', comparableUnit: 'USD/kWh' });
    expect(res.current).toMatchObject({ median: '1000.0000', medianUnit: '200.000000' });
    expect(res.sellers[0].offers[0]).toMatchObject({ unitUsd: '200.000000' });
    const without = await get(`/products/${unknown.id}/market`);
    expect(without.product).toMatchObject({ comparableQty: null, comparableUnit: 'USD/kWh' });
    expect(without.current).toMatchObject({ median: '1000.0000', medianUnit: null });
  });

  it('GET /products/:masterId/market: solo ofertas confirmadas del mismo producto, con la medida de su mercado', async () => {
    const m = (await owner.masterProduct.create({ data: { categoryId: (await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } })).id, brand: `${TAG}-Sol`, model: 'Comparado', attributes: { potencia_w: 550 }, comparableQty: '550' } })).id;
    const empty = await get(`/products/${m}/market`);
    expect(empty).toMatchObject({ basis: 'OFERTADO', current: { offers: 0, sellers: 0, median: null, from: null, to: null }, sellers: [] });

    const [c1, c2] = [await createCompetitor(), await createCompetitor()];
    const usd = (competitorId: string | null, price: string, date: string, extra: object = {}) => createOffer({ competitorId, price, currency: 'USD', date, ...extra });
    const a = await usd(c1.id, '130', '2026-11-20');
    await as(http().patch(`/offers/${a.id}`), comprasA).send({ price: '110', date: '2026-12-01' }).expect(200);
    const b = await usd(c2.id, '165', '2026-12-02');
    const particular = await usd(null, '120', '2026-12-03', { sellerName: NAME, sellerPhone: PHONE });
    const sinUsd = await createOffer({ competitorId: c2.id, price: '50', currency: 'XYZ', date: '2026-12-03' });
    const gone = await usd(c1.id, '1', '2026-12-03');
    await as(http().patch(`/offers/${gone.id}`), comprasA).send({ available: false }).expect(200);
    const wanted = await usd(c1.id, '2', '2026-12-03', { kind: 'SOLICITUD' });
    for (const o of [a, b, particular, sinUsd, gone, wanted]) await confirm(o.id, m);
    // Pendiente de confirmar o de otro producto: fuera.
    const pending = await usd(c1.id, '3', '2026-12-03');
    await owner.offerProductMatch.create({ data: { tenantId: A, offerId: pending.id, masterProductId: m, method: 'ATRIBUTOS', status: 'PENDIENTE', confidence: '0.9' } });
    const other = await usd(c1.id, '4', '2026-12-03');
    await confirm(other.id, masterNoQty);

    const res = await get(`/products/${m}/market`, ventasA);
    expect(res.product).toMatchObject({ id: m, market: 'energia', comparableQty: '550.0000', comparableUnit: 'USD/W' });
    expect(res.current).toMatchObject({
      offers: 3, sellers: 3, last: '120.0000', min: '110.0000', median: '120.0000', max: '165.0000',
      minUnit: '0.200000', medianUnit: '0.218182', maxUnit: '0.300000', from: '2026-12-01', to: '2026-12-03',
    });
    const seller = (id: string) => res.sellers.find((s: Body) => s.competitorId === id);
    expect(seller(c1.id)).toMatchObject({ name: c1.name, last: '110.0000', lastUnit: '0.200000', lastDate: '2026-12-01' });
    expect(seller(c1.id).offers.find((o: Body) => o.id === a.id).series).toEqual([
      { date: '2026-11-20', amountUsd: '130.0000', unitUsd: '0.236364' },
      { date: '2026-12-01', amountUsd: '110.0000', unitUsd: '0.200000' },
    ]);
    expect(res.sellers.find((s: Body) => s.competitorId === null)).toMatchObject({ name: null, last: '120.0000' });
    const ids = res.sellers.flatMap((s: Body) => s.offers.map((o: Body) => o.id));
    for (const out of [wanted, pending, other]) expect(ids).not.toContain(out.id);
    expect(JSON.stringify(res)).not.toMatch(PRIVATE);

    // Las dudosas se enseñan, pero no entran en las cifras; cada excluida cuenta una vez, con su motivo.
    const doubt = async (id: string) => as(http().patch(`/offers/${id}`), comprasA).send({ confidence: 'DUDOSO' }).expect(200);
    const noPrice = await createOffer({ competitorId: c1.id });
    await confirm(noPrice.id, m);
    await doubt(b.id);
    await doubt(gone.id);
    const partial = await get(`/products/${m}/market`);
    expect(partial.current).toMatchObject({
      offers: 2, sellers: 2, min: '110.0000', median: '115.0000', max: '120.0000', last: '120.0000', maxUnit: '0.218182',
      excluded: { dubious: 1, withoutUsd: 1, unavailable: 1, withoutPrice: 1, requests: 1 },
    });
    const listed = partial.sellers.flatMap((s: Body) => s.offers) as Body[];
    const reason = (id: string) => listed.find((o) => o.id === id)?.excluded;
    expect([a, b, sinUsd, gone, noPrice].map((o) => reason(o.id))).toEqual([null, 'DUDOSA', 'SIN_USD', 'AGOTADA', 'SIN_PRECIO']);
    expect(listed.find((o) => o.id === b.id)).toMatchObject({ confidence: 'DUDOSO', priceUsd: '165.0000', lastSeenOn: '2026-12-02' });
    expect(partial.sellers.find((s: Body) => s.competitorId === c2.id)).toMatchObject({ last: null, lastDate: null });

    await doubt(a.id);
    await doubt(particular.id);
    expect((await get(`/products/${m}/market`)).current).toMatchObject({
      offers: 0, sellers: 0, last: null, min: null, median: null, max: null, minUnit: null, medianUnit: null, maxUnit: null, from: null, to: null, excluded: { dubious: 3 },
    });

    // Sin medida en el producto no hay precio por medida, pero sí precio.
    const noQty = await get(`/products/${masterNoQty}/market`);
    expect(noQty.current).toMatchObject({ median: '4.0000', medianUnit: null });
  });
});
