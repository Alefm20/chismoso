// Carga de los Excel de precios contra Postgres real y la API completa, conectada como
// chismoso_api. Archivos, vendedores y teléfonos inventados.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { todayIn } from '../../src/modules/fx/exchange-rate.service.js';
import { OfferPriceService } from '../../src/modules/market/offer-price.service.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from '../auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { agentSession } from '../helpers/agent-session.js';
import {
  buildPreciosWorkbook, buildRevolicoWorkbook, PRECIOS_HEADER, preciosRows, preciosRows149, PRECIOS_SELLER, PRIVATE_SELLER, revolicoRows, type PreciosRow,
} from '../fixtures/market-xlsx.js';

type Body = Record<string, any>;
type Person = { cookie: string; tenant: string };
const TAG = `s6i${randomUUID().slice(0, 6)}`;
const row = (date: string, product: string, price: number | string | null, seller = 'Tienda Uno'): PreciosRow => [date, product, seller, price, null, '1 panel', 'Paneles', null, null];

describe('Importar precios (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let seriesId: string;
  let lectura: string;
  const tenants: string[] = [];
  const emails: string[] = [];
  const envBefore = { enc: process.env.CONTACTS_ENC_KEY, hmac: process.env.CONTACTS_HMAC_KEY };

  const http = () => webClient(app);
  const as = (r: request.Test, p: Person) => r.set('Cookie', p.cookie).set('X-Tenant-Id', p.tenant);
  const member = async (tenant: string, role: 'compras' | 'solo-lectura' = 'compras'): Promise<Person> => {
    const m = await createMember(owner, tenant, await templateRoleId(owner, role));
    emails.push(m.email);
    return { cookie: await sessionCookie(m.id), tenant };
  };
  /** Cada prueba, con su empresa: las cargas de una no cuentan en otra. */
  const company = async () => {
    const { id } = await createTenant(owner, 'Imp');
    tenants.push(id);
    await owner.tenantRateUsage.create({ data: { tenantId: id, usage: 'MERCADO', seriesId } });
    return member(id);
  };
  const upload = (p: Person, file: Buffer, currency?: string, name = 'precios.xlsx') => {
    const r = as(http().post('/offers/import/preview'), p).attach('file', file, name);
    return currency ? r.field('currency', currency) : r;
  };
  const preview = async (p: Person, file: Buffer, currency?: string): Promise<Body> => (await upload(p, file, currency).expect(201)).body;
  const commit = (p: Person, previewId: string, extra: object = {}) => as(http().post('/offers/import/commit'), p).send({ previewId, ...extra });
  const load = async (p: Person, file: Buffer, extra: object = {}): Promise<Body> => (await commit(p, (await preview(p, file)).previewId, extra).expect(201)).body;
  const get = async (p: Person, path: string): Promise<Body> => (await as(http().get(path), p).expect(200)).body;
  const only = (rows: PreciosRow[]) => buildPreciosWorkbook(rows, { evolution: false });
  const offers = (tenant: string) => owner.offer.findMany({ where: { tenantId: tenant }, include: { priceHistory: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] } } });
  const history = (o: Awaited<ReturnType<typeof offers>>[number]) => o.priceHistory.map((h) => `${h.date.toISOString().slice(0, 10)} ${h.amount.toString()}`);
  const statuses = (b: Body) => Object.fromEntries(['NUEVA', 'ACTUALIZA', 'SIN_CAMBIOS', 'ERROR'].map((s) => [s, b.rows.filter((r: Body) => r.status === s).length]));

  beforeAll(async () => {
    process.env.CONTACTS_ENC_KEY = Buffer.alloc(32, 0x41).toString('base64');
    process.env.CONTACTS_HMAC_KEY = Buffer.alloc(32, 0x42).toString('base64');
    app = await bootApi();
    owner = await createOwnerPrisma();
    seriesId = (await owner.exchangeRateSeries.create({ data: { key: `${TAG}-mercado`, name: 'Mercado de prueba' } })).id;
    await owner.exchangeRate.create({ data: { seriesId, from: 'USD', to: 'CUP', rate: '925', date: new Date('2026-11-21T00:00:00Z') } });
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenants(tenants, emails);
      if (seriesId) {
        await owner.exchangeRate.deleteMany({ where: { seriesId } });
        await owner.exchangeRateSeries.deleteMany({ where: { id: seriesId } });
      }
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.$disconnect();
    }
    await app?.close();
    for (const [key, value] of [['CONTACTS_ENC_KEY', envBefore.enc], ['CONTACTS_HMAC_KEY', envBefore.hmac]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('149 filas y 19 evoluciones entran con sus fechas; confirmar hace lo que dijo la vista previa y repetir no duplica', async () => {
    const p = await company();
    const file = await buildPreciosWorkbook(preciosRows149());
    const seen = await preview(p, file);
    expect(seen).toMatchObject({ format: 'PRECIOS', sheets: ['Precios', 'Evolución'], ignoredSheets: [], needsCurrency: false, total: 168, valid: 168, invalid: 0, offersToCreate: 19, offersToUpdate: 0, usdMissing: 0, unregisteredSellers: 4 });
    expect(statuses(seen)).toMatchObject({ NUEVA: 19, ERROR: 0 });
    expect(await owner.offer.count({ where: { tenantId: p.tenant } })).toBe(0);

    const done = (await commit(p, seen.previewId).expect(201)).body;
    expect(done).toMatchObject({ complete: true, message: null, offersCreated: 19, offersUpdated: 0, pricesAdded: seen.pricesToAdd, competitorsCreated: 0, skipped: 0, offersPending: 0 });
    const stored = await offers(p.tenant);
    expect(stored).toHaveLength(19);
    expect(stored.reduce((n, o) => n + o.priceHistory.length, 0)).toBe(seen.pricesToAdd);
    const rows = preciosRows149();
    for (const o of stored) {
      const mine = rows.filter((r) => r[1] === o.title);
      // El historial guarda los cambios; el vigente es el último, con su fecha.
      expect(history(o)).toEqual(mine.filter((r, i) => i === 0 || r[3] !== mine[i - 1][3]).map((r) => `${r[0]} ${r[3]}`));
      expect(o.currentPrice?.toString()).toBe(String(mine.at(-1)![3]));
      expect(todayIn('America/Havana', o.firstSeenAt)).toBe(mine[0][0]);
      expect(todayIn('America/Havana', o.lastSeenAt)).toBe(mine.at(-1)![0]);
    }

    const again = await preview(p, file);
    expect(again).toMatchObject({ offersToCreate: 0, offersToUpdate: 0, pricesToAdd: 0 });
    expect(statuses(again)).toEqual({ NUEVA: 0, ACTUALIZA: 0, SIN_CAMBIOS: 168, ERROR: 0 });
    expect((await commit(p, again.previewId).expect(201)).body).toMatchObject({ complete: true, offersCreated: 0, offersUpdated: 0, pricesAdded: 0 });
    const events = await owner.auditEvent.findMany({ where: { tenantId: p.tenant, action: 'ofertas.importar' }, orderBy: { occurredAt: 'asc' } });
    expect(events.map((e) => e.after)).toMatchObject([{ ofertasNuevas: 19, precios: seen.pricesToAdd }, { ofertasNuevas: 0, precios: 0 }]);
    expect(events.every((e) => e.userId !== null && e.origin === 'WEB')).toBe(true);
    expect((await offers(p.tenant)).reduce((n, o) => n + o.priceHistory.length, 0)).toBe(seen.pricesToAdd);
  });

  it('confirmar dos veces, o a la vez, carga una sola; dos personas con el mismo archivo, también', async () => {
    const p = await company();
    const file = await buildPreciosWorkbook();
    const { previewId } = await preview(p, file);
    const both = await Promise.all([commit(p, previewId), commit(p, previewId), commit(p, previewId)]);
    expect(both.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(both[1].body).toEqual(both[0].body);
    expect((await commit(p, previewId).expect(201)).body).toEqual(both[0].body);
    expect(await owner.offer.count({ where: { tenantId: p.tenant } })).toBe(3);

    const q = await member(p.tenant);
    const other = await only([row('2026-12-01', 'Panel compartido', 100)]);
    const [a, b] = [await preview(p, other), await preview(q, other)];
    const results = await Promise.all([commit(p, a.previewId), commit(q, b.previewId)]);
    expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('IMPORT_CHANGED');
    expect(await owner.offer.count({ where: { tenantId: p.tenant } })).toBe(4);
    expect(await owner.auditEvent.count({ where: { tenantId: p.tenant, action: 'ofertas.importar' } })).toBe(2);
  });

  it('la vista previa es de quien la creó; permisos, solo web y archivos no válidos', async () => {
    const p = await company();
    const colleague = await member(p.tenant);
    lectura = (await member(p.tenant, 'solo-lectura')).cookie;
    const stranger = await company();
    const file = await buildPreciosWorkbook();
    const { previewId } = await preview(p, file);
    for (const who of [colleague, stranger]) expect((await commit(who, previewId).expect(404)).body.error.code).toBe('NOT_FOUND');
    await commit(p, randomUUID()).expect(404);
    await http().post('/offers/import/commit').send({ previewId }).expect(401);
    for (const r of [upload({ ...p, cookie: lectura }, file), commit({ ...p, cookie: lectura }, previewId)]) await r.expect(403);
    // El asistente, con la identidad de quien sí puede en la web.
    const { userId } = await owner.membership.findFirstOrThrow({ where: { tenantId: p.tenant, role: { key: 'compras' } } });
    const agent = await agentSession(owner, { id: userId }, p.tenant);
    await http().post('/offers/import/preview').set(agent.headers).attach('file', file, 'precios.xlsx').expect(403);
    await http().post('/offers/import/commit').set(agent.headers).send({ previewId }).expect(403);
    const code = async (r: request.Test, status: number) => (await r.expect(status)).body.error.code;
    expect(await code(as(http().post('/offers/import/preview'), p), 422)).toBe('IMPORT_FILE_REQUIRED');
    expect(await code(upload(p, Buffer.from('hola')), 422)).toBe('IMPORT_INVALID_FILE');
    expect(await code(upload(p, Buffer.alloc(5 * 1024 * 1024 + 1)), 413)).toBe('PAYLOAD_TOO_LARGE');
    expect(await code(upload(p, file, 'dólares'), 422)).toBe('VALIDATION_ERROR');
    const bad = await preview(p, await only([row('2026-12-01', 'Panel', '1.234')]));
    expect(bad).toMatchObject({ valid: 0, invalid: 1 });
    expect(await code(commit(p, bad.previewId), 422)).toBe('IMPORT_EMPTY');
  });

  it('nombres y teléfonos: cifrados en la base; ni en la vista previa, ni en errores, ni en la auditoría', async () => {
    const p = await company();
    const names = /Persona Inventada|50000[01]\d\d|5000 0\d\d\d/;
    const precios = await preview(p, await only([
      row('2026-12-01', 'Panel A llamar 5000 0246', 100, 'Persona Inventada (Revolico)'), row('2026-12-01', 'Panel B', '1.234', 'Persona Inventada'), row('2026-12-02', 'Panel C', 90, 'Persona Inventada'),
    ]));
    expect(precios.rows.map((r: Body) => [r.status, r.seller])).toEqual([['NUEVA', 'PARTICULAR'], ['ERROR', null], ['NUEVA', 'SIN_REGISTRAR']]);
    await commit(p, precios.previewId).expect(201);
    const ads = revolicoRows();
    ads[1][8] = '53000246';
    const revolico = await preview(p, await buildRevolicoWorkbook(ads));
    await commit(p, revolico.previewId).expect(201);
    const seen = [
      precios, revolico, await get(p, '/offers?pageSize=100'), await get(p, '/matches/queue?suggested=false&pageSize=100'), await get(p, '/competitors?pageSize=100'),
      await owner.auditEvent.findMany({ where: { tenantId: p.tenant } }), await owner.offer.findMany({ where: { tenantId: p.tenant }, omit: { sellerNameEnc: true, sellerPhoneEnc: true } }),
    ];
    expect(JSON.stringify(seen)).not.toMatch(names);
    expect(JSON.stringify(seen)).not.toContain('53000246');
    for (const o of await owner.offer.findMany({ where: { tenantId: p.tenant } })) {
      for (const bytes of [o.sellerNameEnc, o.sellerPhoneEnc]) expect(Buffer.from(bytes ?? []).toString('utf8')).not.toMatch(names);
      expect(o.sellerName).toBeNull();
    }
    const list = (await get(p, '/offers?pageSize=100')).items as Body[];
    const seller = async (title: string) => get(p, `/offers/${list.find((o) => o.title === title)!.id}/seller`);
    expect(await seller('Panel C')).toMatchObject({ sellerName: 'Persona Inventada', phone: null });
    expect(await seller('Brother TN-1050')).toMatchObject({ sellerName: null, phone: '50000006' });
  });

  it('competencias: se unen las registradas; crear las demás hay que pedirlo, y un particular nunca se crea', async () => {
    const p = await company();
    const sol = (await as(http().post('/competitors'), p).send({ name: `  ${PRECIOS_SELLER.toUpperCase()} ` }).expect(201)).body;
    const rows = [...preciosRows(), row('2026-12-01', 'Panel Uno', 100, 'Tienda Uno'), row('2026-12-01', 'Panel Dos', 100, 'tienda  uno')];
    const file = await buildPreciosWorkbook(rows);
    const first = await preview(p, file);
    expect(first).toMatchObject({ unregisteredSellers: 1 });
    expect(first.rows[0]).toMatchObject({ seller: 'COMPETENCIA', competitor: { id: sol.id } });
    expect((await commit(p, first.previewId).expect(201)).body).toMatchObject({ competitorsCreated: 0 });
    const titles = async () => Object.fromEntries((await owner.offer.findMany({ where: { tenantId: p.tenant }, include: { competitor: true } })).map((o) => [o.title.slice(0, 9), o.competitor?.name ?? null]));
    expect(await titles()).toMatchObject({ 'Panel Uno': null, 'Boviet 55': null });
    // Con el mismo archivo, ya cargado: solo se unen a su competencia.
    expect(await load(p, file, { createCompetitors: true })).toMatchObject({ competitorsCreated: 1, offersCreated: 0, offersUpdated: 2, pricesAdded: 0 });
    expect(await titles()).toMatchObject({ 'Panel Uno': 'Tienda Uno', 'Panel Dos': 'Tienda Uno', 'Boviet 55': null });
    expect((await owner.competitor.findMany({ where: { tenantId: p.tenant } })).map((c) => c.name)).not.toContain(PRIVATE_SELLER);
    // Dos con el mismo nombre: no se elige una ni se crea otra.
    await as(http().post('/competitors'), p).send({ name: 'Tienda Uno' }).expect(201);
    const twice = await preview(p, await only([row('2026-12-01', 'Panel Tres', 100, 'Tienda Uno')]));
    expect(twice.rows[0].warnings).toEqual([expect.stringMatching(/varias competencias/)]);
    expect((await commit(p, twice.previewId, { createCompetitors: true }).expect(201)).body).toMatchObject({ competitorsCreated: 0 });
  });

  it('Revolico: USD con la tasa de la empresa, vendedor reconocido por su teléfono y confianza por la mediana', async () => {
    const p = await company();
    const c = (await as(http().post('/competitors'), p).send({ name: 'Tóner Demo' }).expect(201)).body;
    await as(http().post(`/competitors/${c.id}/contacts`), p).send({ phone: '+53 5000 0001' }).expect(201);
    const seen = await preview(p, await buildRevolicoWorkbook());
    // El precio en CUP es del 22; la tasa, del 21.
    expect(seen).toMatchObject({ fileRate: '925.0000', usdMissing: 0, offersToCreate: 7, pricesToAdd: 6, ignoredSheets: ['Resumen por modelo', 'Notas'] });
    await commit(p, seen.previewId).expect(201);
    const all = await offers(p.tenant);
    const cup = all.find((o) => o.currency === 'CUP')!;
    expect(cup.currentPriceUsd?.toFixed(4)).toBe('12.0000');
    expect(all.filter((o) => o.competitorId === c.id).map((o) => o.title).sort((x, y) => x.localeCompare(y))).toEqual(['HP 83A', 'HP 85A']);
    expect(all.find((o) => o.currentPrice?.toString() === '30')).toMatchObject({ confidence: 'DUDOSO' });
    expect(all.find((o) => o.title === 'Brother TN-1050')).toMatchObject({ confidence: 'DUDOSO', currentPrice: null });
  });

  it('un archivo posterior añade; uno con fechas anteriores entra en su sitio y no cambia el vigente', async () => {
    const p = await company();
    await load(p, await only([row('2026-12-01', 'Panel X', 100)]));
    const [before] = await offers(p.tenant);
    await as(http().patch(`/offers/${before.id}`), p).send({ note: 'escrita a mano' }).expect(200);
    const file = await only([row('2026-12-10', 'Panel X', 90), row('2026-11-10', 'Panel X', 120), row('2026-12-10', 'Panel Y', 50)]);
    const seen = await preview(p, file);
    expect(seen.rows.map((r: Body) => [r.status, r.pricesToAdd])).toEqual([['ACTUALIZA', 1], ['ACTUALIZA', 1], ['NUEVA', 1]]);
    expect((await commit(p, seen.previewId).expect(201)).body).toMatchObject({ offersCreated: 1, offersUpdated: 1, pricesAdded: 3 });
    const x = (await offers(p.tenant)).find((o) => o.title === 'Panel X')!;
    expect(x).toMatchObject({ note: 'escrita a mano' });
    expect(x.currentPrice?.toString()).toBe('90');
    expect(history(x).filter((h) => !h.endsWith(' 100'))).toEqual(['2026-11-10 120', '2026-12-10 90']);
    expect(todayIn('America/Havana', x.firstSeenAt)).toBe('2026-11-10');
  });

  it('una oferta archivada no vuelve ni se duplica al cargarla otra vez; con el canal archivado no se carga nada', async () => {
    const p = await company();
    await load(p, await only([row('2026-12-01', 'Panel X', 100), row('2026-12-01', 'Panel Z', 200)]));
    const gone = (await offers(p.tenant)).find((o) => o.title === 'Panel X')!;
    await as(http().delete(`/offers/${gone.id}`), p).expect(200);
    const later = await only([row('2026-12-05', 'Panel X', 150), row('2026-12-05', 'Panel Z', 250)]);
    const seen = await preview(p, later);
    expect(statuses(seen)).toEqual({ NUEVA: 0, ACTUALIZA: 1, SIN_CAMBIOS: 0, ERROR: 1 });
    await commit(p, seen.previewId).expect(201);
    const stored = await offers(p.tenant);
    expect(stored).toHaveLength(2);
    expect(history(stored.find((o) => o.id === gone.id)!)).toEqual(['2026-12-01 100']);
    expect(stored.find((o) => o.id === gone.id)!.archivedAt).not.toBeNull();
    // Al recuperarla vuelve a admitir precios.
    await as(http().patch(`/offers/${gone.id}`), p).send({ archived: false }).expect(200);
    expect(await load(p, later)).toMatchObject({ offersCreated: 0, offersUpdated: 1, pricesAdded: 1 });

    const waiting = await preview(p, await only([row('2026-12-06', 'Panel Y', 300)]));
    await owner.sourceChannel.update({ where: { id: gone.channelId }, data: { archivedAt: new Date() } });
    expect((await commit(p, waiting.previewId).expect(409)).body.error.code).toBe('CHANNEL_ARCHIVED');
    expect((await upload(p, later).expect(409)).body.error.code).toBe('CHANNEL_ARCHIVED');
    expect(await offers(p.tenant)).toHaveLength(2);
  });

  it('sin moneda se pregunta para todo el archivo; si algo cambia tras la vista previa, no carga nada', async () => {
    const p = await company();
    const file = await buildPreciosWorkbook([row('2026-12-01', 'Panel X', 1000)], { evolution: false, header: PRECIOS_HEADER.map((h) => (h.startsWith('Precio') ? 'Precio' : h)) });
    expect(await preview(p, file)).toMatchObject({ needsCurrency: true, valid: 0 });
    const seen = await preview(p, file, 'cup');
    expect(seen).toMatchObject({ needsCurrency: false, valid: 1, rows: [{ currency: 'CUP', price: '1000.0000' }] });
    // Entre medias otra persona registra esa tienda.
    await as(http().post('/competitors'), p).send({ name: 'Tienda Uno' }).expect(201);
    expect((await commit(p, seen.previewId).expect(409)).body.error.code).toBe('IMPORT_CHANGED');
    expect(await owner.offer.count({ where: { tenantId: p.tenant } })).toBe(0);
    expect(await load(p, await only([row('2026-12-01', 'Panel X', 100)]))).toMatchObject({ offersCreated: 1 });
  });

  it('si un trozo falla, dice cuánto falta; confirmar otra vez termina sin duplicar', async () => {
    const p = await company();
    const file = await only(Array.from({ length: 700 }, (_, i) => row('2026-12-01', `Panel ${String(i).padStart(4, '0')}`, 100 + i)));
    const { previewId } = await preview(p, file);
    const prices = app.get(OfferPriceService);
    const real = prices.observeMany.bind(prices);
    const spy = vi.spyOn(prices, 'observeMany').mockImplementationOnce(real).mockRejectedValueOnce(new Error('dato privado 50000246'));
    const part = (await commit(p, previewId).expect(201)).body;
    spy.mockRestore();
    expect(part).toMatchObject({ complete: false, offersCreated: 300, offersPending: 400, message: expect.stringMatching(/faltan 400 ofertas de 700/) });
    expect(part.message).not.toContain('50000246');
    expect(await owner.offer.count({ where: { tenantId: p.tenant } })).toBe(300);
    expect((await commit(p, previewId).expect(201)).body).toMatchObject({ complete: true, message: null, offersCreated: 700, pricesAdded: 700, offersPending: 0 });
    expect(await owner.offerPriceHistory.count({ where: { tenantId: p.tenant } })).toBe(700);
  });

  it('lo importado entra en la cola de emparejar y no se empareja solo', async () => {
    const p = await company();
    const paneles = await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } });
    const brand = `${TAG}sol`;
    await owner.masterProduct.create({ data: { brand, model: 'SX-590', categoryId: paneles.id, attributes: { potencia_w: 590 } } });
    expect(await load(p, await only([row('2026-12-01', `${brand} SX-590, 590 W`, 100), row('2026-12-01', `${brand} SX-590, 450 W`, 80)]))).toMatchObject({ suggestions: 1 });
    const queue = await get(p, '/matches/queue');
    expect(queue).toMatchObject({ total: 1, items: [{ offer: { title: `${brand} SX-590, 590 W`, match: null }, suggestions: [{ method: 'EXACTO', market: 'energia' }] }] });
    expect(await owner.offerProductMatch.count({ where: { tenantId: p.tenant, status: 'CONFIRMADO' } })).toBe(0);
  });

  it('5.000 filas: se cargan enteras en un tiempo razonable y con la API atendiendo', async () => {
    const p = await company();
    const file = await only(Array.from({ length: 5000 }, (_, i) => row(`2026-12-${String(1 + (i % 5)).padStart(2, '0')}`, `Panel volumen ${Math.floor(i / 5)} de 550 W`, 100 + (i % 7), `Tienda ${Math.floor(i / 5) % 20}`)));
    const t0 = Date.now();
    const seen = await preview(p, file);
    const t1 = Date.now();
    expect(seen).toMatchObject({ valid: 5000, offersToCreate: 1000 });
    const waits: number[] = [];
    let running = true;
    const probe = (async () => {
      while (running) {
        const from = Date.now();
        await http().get('/health');
        waits.push(Date.now() - from);
        await new Promise((r) => setTimeout(r, 50));
      }
    })();
    const done = (await commit(p, seen.previewId, { createCompetitors: true }).expect(201)).body;
    const t2 = Date.now();
    running = false;
    await probe;
    console.info(`5.000 filas: vista previa ${t1 - t0} ms, confirmar ${t2 - t1} ms, /health más lento ${Math.max(...waits)} ms`);
    expect(done).toMatchObject({ complete: true, offersCreated: 1000, competitorsCreated: 20, pricesAdded: seen.pricesToAdd });
    expect(await owner.offerPriceHistory.count({ where: { tenantId: p.tenant } })).toBe(seen.pricesToAdd);
  }, 180_000);
});
