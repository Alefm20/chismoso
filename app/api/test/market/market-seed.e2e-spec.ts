// La carga por orden (dist/seed-market.js) contra Postgres real, como chismoso_api. Archivos,
// marcas, vendedores y teléfonos inventados. Solo trabaja en la empresa principal: aquí se
// pone una de prueba en su lugar y al final se devuelve la de siempre.
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { KnowledgeProjector } from '../../src/modules/knowledge/knowledge.projector.js';
import { MarketSeedService, SEED_FILE_ACTION, type SeedSummary } from '../../src/modules/market/market-seed.service.js';
import { MatchesService } from '../../src/modules/market/matches.service.js';
import { SeedMarketModule } from '../../src/seed-market.module.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from '../auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { buildPreciosWorkbook, buildRevolicoWorkbook, buildSheets, type PreciosRow, type RevolicoRow } from '../fixtures/market-xlsx.js';

const BRAND = 'Demozeta';
const SHARED = 'Precio único del anuncio (varios modelos)';
const ALONE = 'Precio del anuncio';
const PHONES = ['50000011', '50000012', '50000013', '50000014'];
const SHOP = 'Tienda Demozeta';

const precio = (date: string, product: string, price: number | null, seller = SHOP, condition = '1 panel', category = 'Paneles'): PreciosRow => [date, product, seller, price, null, condition, category, null, null];
const PRECIOS: PreciosRow[] = [
  precio('2026-11-20', `${BRAND} PX-59001, 590 W`, 130), precio('2026-11-25', `${BRAND} PX-59001, 590 W`, 120),
  precio('2026-11-20', `${BRAND} PX-59001, 590 W (pallet)`, 110, SHOP, 'Por panel, pallet de 33'),
  precio('2026-11-20', 'Tomacorriente de superficie', 1, SHOP, '1 unidad', 'Materiales'),
  precio('2026-11-20', `${BRAND} 550 W (modelo no indicado)`, 150, 'Ana Inventada (Revolico)'),
];
const ad = (model: string, price: number | null, phone: string, n: string, origin = price === null ? 'Sin precio (a consultar)' : ALONE, place = 'Plaza'): RevolicoRow =>
  [BRAND, model, price, price === null ? null : 'USD', origin, '2026-11-21', place, phone, `7700${n}`];
const REVOLICO: RevolicoRow[] = [
  ad('85A', 10, PHONES[0], '01'), ad('85A', 11, PHONES[1], '02', ALONE, 'Playa'), ad('85A', 40, PHONES[2], '03', SHARED, 'Cerro'), ad('83A', 40, PHONES[2], '03', SHARED, 'Cerro'),
  ad('83A', 1, `+53 ${PHONES[0]}`, '04', ALONE, 'Regla'), ad('TN-1050', null, PHONES[0], '05'), ad('TN1050', 20, PHONES[1], '06', ALONE, 'Playa'),
];

describe('Carga de la competencia por orden (e2e)', () => {
  let app: INestApplication<App>;
  let module: TestingModule;
  let seed: MarketSeedService;
  let owner: PrismaClient;
  let principal: string;
  let folder: string;
  let tenant: string;
  let person: { id: string; cookie: string };
  const tenants: string[] = [];
  const emails: string[] = [];
  const envBefore = { enc: process.env.CONTACTS_ENC_KEY, hmac: process.env.CONTACTS_HMAC_KEY };

  const as = (method: 'get' | 'post' | 'patch' | 'delete', path: string) => webClient(app)[method](path).set('Cookie', person.cookie).set('X-Tenant-Id', tenant);
  const put = async (precios: PreciosRow[], revolico: RevolicoRow[]) => {
    await writeFile(join(folder, 'a.xlsx'), await buildPreciosWorkbook(precios, { evolution: false }));
    await writeFile(join(folder, 'sub', 'b.XLSX'), await buildRevolicoWorkbook(revolico));
  };
  const offers = () => owner.offer.findMany({ where: { tenantId: tenant }, include: { competitor: true, matches: { include: { masterProduct: true } }, channel: true }, orderBy: [{ title: 'asc' }, { firstSeenAt: 'asc' }, { externalId: 'asc' }] });
  const named = async (title: string) => (await offers()).filter((o) => o.title === title);
  const everything = async () => {
    const where = { tenantId: tenant };
    return JSON.stringify(await Promise.all([
      owner.offer.findMany({ where, orderBy: { id: 'asc' } }), owner.offerPriceHistory.findMany({ where, orderBy: { id: 'asc' } }), owner.competitor.findMany({ where, orderBy: { id: 'asc' } }),
      owner.competitorContact.findMany({ where, orderBy: { id: 'asc' } }), owner.offerProductMatch.findMany({ where, orderBy: { id: 'asc' } }), owner.tenantProduct.findMany({ where, orderBy: { id: 'asc' } }),
      owner.auditEvent.findMany({ where, orderBy: { id: 'asc' } }), owner.masterProduct.findMany({ orderBy: { id: 'asc' } }),
    ]));
  };
  const makePrincipal = async (id: string) => {
    await owner.tenant.updateMany({ where: { isPrincipal: true }, data: { isPrincipal: false } });
    await owner.tenant.update({ where: { id }, data: { isPrincipal: true } });
  };

  beforeAll(async () => {
    process.env.CONTACTS_ENC_KEY = Buffer.alloc(32, 0x41).toString('base64');
    process.env.CONTACTS_HMAC_KEY = Buffer.alloc(32, 0x42).toString('base64');
    app = await bootApi();
    owner = await createOwnerPrisma();
    principal = (await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } })).id;
    module = await Test.createTestingModule({ imports: [SeedMarketModule] }).compile();
    await module.init();
    seed = module.get(MarketSeedService);
  });

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'chismoso-orden-'));
    await mkdir(join(folder, 'sub'));
    tenant = (await createTenant(owner, 'Orden')).id;
    tenants.push(tenant);
    await makePrincipal(tenant);
    const m = await createMember(owner, tenant, await templateRoleId(owner, 'dueno'));
    emails.push(m.email);
    person = { id: m.id, cookie: await sessionCookie(m.id) };
    const series = await owner.exchangeRateSeries.findUniqueOrThrow({ where: { key: 'ELTOQUE' } });
    await owner.tenantRateUsage.create({ data: { tenantId: tenant, usage: 'MERCADO', seriesId: series.id } });
    await put(PRECIOS, REVOLICO);
    await writeFile(join(folder, 'otro.xlsx'), await buildSheets({ Hoja: [['Nombre', 'SKU'], ['x', 'y']] }));
    await writeFile(join(folder, 'sub', 'copia de a.xlsx'), await buildPreciosWorkbook(PRECIOS, { evolution: false }).then(() => Buffer.from('no es un excel')));
  });

  afterEach(async () => {
    await makePrincipal(principal);
    await rm(folder, { recursive: true, force: true });
    await owner.offerProductMatch.deleteMany({ where: { masterProduct: { brand: BRAND } } });
    await owner.tenantProduct.deleteMany({ where: { masterProduct: { brand: BRAND } } });
    await owner.masterProduct.deleteMany({ where: { brand: BRAND } });
  });

  afterAll(async () => {
    if (owner) {
      if (principal) await makePrincipal(principal);
      await cleanupTenants(tenants, emails);
      await owner.$disconnect();
    }
    await module?.close();
    await app?.close();
    for (const [key, value] of [['CONTACTS_ENC_KEY', envBefore.enc], ['CONTACTS_HMAC_KEY', envBefore.hmac]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('carga los dos Excel, da de alta a los vendedores, crea los modelos y une lo exacto; repetir no cambia nada', async () => {
    const own = await owner.tenantProduct.create({ data: { tenantId: tenant, sku: 'P-1', name: `Tóner compatible con ${BRAND} 85A` } });
    await owner.tenantProduct.create({ data: { tenantId: tenant, sku: 'P-2', name: `Tóner compatible con ${BRAND} 85A y 83A` } });
    const done = await seed.run(folder);
    expect(done).toMatchObject({
      archivos: { cargados: 2, yaCargados: 0, ignorados: 2 },
      nuevo: { ofertas: 11, precios: 10, competencias: 1, vendedoresRevolico: 3, modelos: 4, unionesConfirmadas: 8, productosUnidos: 1 },
      total: { ofertas: 11, precios: 10, preciosSinUsd: 0, competencias: 4, ofertasUnidas: 8, ofertasPorEmparejar: 3 },
    });
    expect((await owner.competitor.findMany({ where: { tenantId: tenant }, orderBy: { name: 'asc' } })).map((c) => c.name)).toEqual([
      'Revolico · Vendedor 1 · Plaza', 'Revolico · Vendedor 2 · Playa', 'Revolico · Vendedor 3 · Cerro', SHOP,
    ]);
    // Cada oferta de Revolico, con su vendedor; el particular del Excel de precios, sin competencia.
    const all = await offers();
    expect(all.filter((o) => !o.competitorId).map((o) => o.title)).toEqual([`${BRAND} 550 W (modelo no indicado)`]);
    // El precio de 1: en una tienda vale; en un particular, no.
    expect((await named('Tomacorriente de superficie'))[0].currentPrice?.toString()).toBe('1');
    expect((await named(`${BRAND} 83A`)).map((o) => [o.currentPrice?.toString() ?? null, o.confidence])).toEqual(expect.arrayContaining([[null, 'DUDOSO'], ['40', 'DUDOSO']]));
    // El precio único no juzga a los demás: 10 y 11 no quedan fuera por el 40.
    expect((await named(`${BRAND} 85A`)).map((o) => [o.currentPrice?.toString(), o.confidence]).sort()).toEqual([['10', 'RUMOR'], ['11', 'RUMOR'], ['40', 'DUDOSO']]);
    // El pallet y lo que no dice el modelo esperan a una persona.
    expect((await named(`${BRAND} PX-59001, 590 W (pallet)`))[0].matches.map((m) => m.status)).toEqual(['PENDIENTE']);
    const panel = await owner.masterProduct.findFirstOrThrow({ where: { brand: BRAND, model: 'PX-59001' }, include: { category: true } });
    expect(panel).toMatchObject({ attributes: { potencia_w: 590 }, category: { path: 'energia/paneles' } });
    expect(await owner.masterProduct.count({ where: { brand: BRAND } })).toBe(4);
    expect((await owner.tenantProduct.findUniqueOrThrow({ where: { id: own.id }, include: { masterProduct: true } })).masterProduct?.model).toBe('85A');
    const confirmed = await owner.auditEvent.findMany({ where: { tenantId: tenant, action: 'ofertas.emparejar.confirmar' } });
    expect(confirmed).toHaveLength(8);
    expect(confirmed.every((e) => e.userId === person.id && JSON.stringify(e.after).includes('83b3fc6eba86'))).toBe(true);

    const before = await everything();
    expect(((await seed.run(folder)) as SeedSummary).nuevo).toEqual({ ofertas: 0, precios: 0, competencias: 0, vendedoresRevolico: 0, modelos: 0, unionesConfirmadas: 0, productosUnidos: 0 });
    expect(await everything()).toBe(before);
    for (const phone of PHONES) expect(before).not.toContain(phone);

    // Un producto que llega después (la lectura de TioDomin) se une aunque los Excel no cambien.
    await owner.tenantProduct.create({ data: { tenantId: tenant, sku: 'P-3', name: `Tóner ${BRAND} 83A` } });
    expect(((await seed.run(folder)) as SeedSummary).nuevo).toMatchObject({ ofertas: 0, productosUnidos: 1 });
    // Con otro vendedor, sigue la numeración y los demás conservan la suya.
    await put(PRECIOS, [ad('85A', 12, PHONES[3], '09', ALONE, 'Regla'), ...REVOLICO]);
    expect(((await seed.run(folder)) as SeedSummary).nuevo).toMatchObject({ ofertas: 1, vendedoresRevolico: 1, unionesConfirmadas: 1 });
    expect((await named(`${BRAND} 85A`)).map((o) => o.competitor?.name).sort()).toEqual([1, 2, 3, 4].map((n) => expect.stringMatching(`^Revolico · Vendedor ${n} · `)));
  });

  it('lo dudoso no entra en la comparación ni en el estudio', async () => {
    await seed.run(folder);
    const master = await owner.masterProduct.findFirstOrThrow({ where: { brand: BRAND, model: '85A' } });
    const { current } = (await as('get', `/products/${master.id}/market`).expect(200)).body;
    expect(current).toMatchObject({ offers: 2, median: '10.5000', max: '11.0000', excluded: { dubious: 1 } });
    const study = (await as('get', `/study/products/${master.id}`)).body;
    expect(JSON.stringify(study)).not.toContain('40.0000');
  });

  it('el cerebro recibe las competencias, lo que ofrecen y nuestro equivalente, y ningún teléfono', async () => {
    await owner.tenantProduct.create({ data: { tenantId: tenant, sku: 'P-1', name: `Tóner ${BRAND} 85A` } });
    await seed.run(folder);
    await app.get(KnowledgeProjector).projectAll(tenant);
    const nodes = await owner.knowledgeNode.findMany({ where: { tenantId: tenant } });
    const edges = await owner.knowledgeEdge.findMany({ where: { tenantId: tenant }, include: { from: true, to: true } });
    expect(nodes.filter((n) => n.type === 'COMPETITOR')).toHaveLength(4);
    expect(new Set(edges.filter((e) => e.relation === 'OFFERS').map((e) => e.from.label)).size).toBe(4);
    expect(edges.filter((e) => e.relation === 'EQUIVALENT_TO').map((e) => e.to.label)).toEqual([`${BRAND} 85A`]);
    const text = JSON.stringify([nodes, edges]);
    for (const phone of PHONES) expect(text.replace(/\D/g, '|')).not.toContain(phone);
    expect(text).not.toContain('Inventada');
  });

  it('parte de lo ya cargado por la pantalla: une a sus vendedores y marca el precio compartido, salvo lo que cambió una persona', async () => {
    for (const [name, file] of [['a.xlsx', await readFile(join(folder, 'a.xlsx'))], ['b.xlsx', await readFile(join(folder, 'sub', 'b.XLSX'))]] as const) {
      const { previewId } = (await as('post', '/offers/import/preview').attach('file', file, name)).body;
      expect((await as('post', '/offers/import/commit').send({ previewId, createCompetitors: true })).body).toMatchObject({ complete: true });
    }
    const revolico = async () => (await offers()).filter((o) => o.channel.baseUrl === 'importacion:revolico');
    expect((await revolico()).filter((o) => o.competitorId)).toHaveLength(0);
    // Como las dejaba el importador anterior: el precio compartido, igual que los demás.
    const shared = (await revolico()).filter((o) => o.currentPrice?.toString() === '40');
    expect(shared).toHaveLength(2);
    await owner.offer.updateMany({ where: { id: { in: shared.map((o) => o.id) } }, data: { confidence: 'DUDOSO' } });
    await as('patch', `/offers/${shared[0].id}`).send({ confidence: 'CONFIRMADO' }).expect(200);
    await owner.offer.update({ where: { id: shared[1].id }, data: { confidence: 'RUMOR' } });

    expect(await seed.run(folder)).toMatchObject({ nuevo: { ofertas: 0, precios: 0, vendedoresRevolico: 3 }, ofertasActualizadas: 7 });
    const after = await revolico();
    expect(after.every((o) => o.competitorId)).toBe(true);
    expect(after.find((o) => o.id === shared[0].id)?.confidence).toBe('CONFIRMADO');
    expect(after.find((o) => o.id === shared[1].id)?.confidence).toBe('DUDOSO');
    const before = await everything();
    await seed.run(folder);
    expect(await everything()).toBe(before);
  });

  it('respeta a las personas: un rechazo, una competencia archivada o con otro nombre, un modelo archivado y un producto separado', async () => {
    const own = await owner.tenantProduct.create({ data: { tenantId: tenant, sku: 'P-1', name: `Tóner ${BRAND} 85A` } });
    await seed.run(folder);
    const [first, second] = await owner.competitor.findMany({ where: { tenantId: tenant, name: { startsWith: 'Revolico' } }, orderBy: { name: 'asc' } });
    const shop = await owner.competitor.findFirstOrThrow({ where: { tenantId: tenant, name: SHOP } });
    await as('delete', `/competitors/${first.id}`).expect(200);
    await as('patch', `/competitors/${second.id}`).send({ name: 'Juanito Tóner' }).expect(200);
    await as('patch', `/competitors/${shop.id}`).send({ name: 'Otra Razón Social' }).expect(200);
    await as('patch', `/products/${own.id}`).send({ masterProductId: null }).expect(200);
    const panel = await owner.masterProduct.findFirstOrThrow({ where: { brand: BRAND, model: 'PX-59001' } });
    const match = await owner.offerProductMatch.findFirstOrThrow({ where: { tenantId: tenant, masterProduct: { model: '83A' } } });
    await owner.offerProductMatch.update({ where: { id: match.id }, data: { status: 'RECHAZADO', decidedBy: person.id } });
    await owner.masterProduct.update({ where: { id: panel.id }, data: { archivedAt: new Date() } });
    const before = JSON.parse(await everything());
    // Un precio nuevo obliga a cargar: ni así reaparece nada de lo anterior.
    await put([...PRECIOS, precio('2026-12-01', `${BRAND} PX-59001, 590 W`, 115)], REVOLICO);
    expect(((await seed.run(folder)) as SeedSummary).nuevo).toEqual({ ofertas: 0, precios: 1, competencias: 0, vendedoresRevolico: 0, modelos: 0, unionesConfirmadas: 0, productosUnidos: 0 });
    const after = JSON.parse(await everything());
    for (const i of [2, 3, 5, 7]) expect(after[i]).toEqual(before[i]);
    expect(after[4].find((m: { id: string }) => m.id === match.id).status).toBe('RECHAZADO');
  });

  it('sin Excel o sin carpeta lo dice en una línea, no carga nada y no falla', async () => {
    const before = await everything();
    await rm(folder, { recursive: true });
    for (const make of [false, true]) {
      if (make) await mkdir(folder);
      const done = await seed.run(folder, { waitForStore: true });
      expect(done).toEqual({ mensaje: expect.stringMatching(/^No hay ningún \.xlsx en la carpeta[^\n]*$/) });
    }
    expect(await everything()).toBe(before);
  });

  it('un archivo ya cargado no se importa otra vez, aunque cambie de nombre: lo que editó o archivó una persona se queda', async () => {
    await seed.run(folder);
    const [o] = await named(`${BRAND} 85A`);
    const shop = await owner.competitor.findFirstOrThrow({ where: { tenantId: tenant, name: SHOP } });
    const master = await owner.masterProduct.findFirstOrThrow({ where: { brand: BRAND, model: 'TN-1050' } });
    await as('patch', `/offers/${o.id}`).send({ price: '99', currency: 'USD', note: 'Lo dijo por teléfono' }).expect(200);
    await as('delete', `/competitors/${shop.id}`).expect(200);
    await owner.offerProductMatch.updateMany({ where: { tenantId: tenant, masterProductId: master.id }, data: { status: 'PENDIENTE', decidedBy: null, decidedAt: null } });
    await owner.masterProduct.update({ where: { id: master.id }, data: { model: 'Otro modelo', aliases: [] } });
    // Ni siquiera sin tasa de mercado falla: no hay nada que cargar.
    await owner.tenantRateUsage.updateMany({ where: { tenantId: tenant }, data: { archivedAt: new Date() } });
    const before = await everything();
    await rename(join(folder, 'a.xlsx'), join(folder, 'sub', 'otro nombre.xlsx'));
    expect(await seed.run(folder)).toMatchObject({ archivos: { cargados: 0, yaCargados: 2 }, nuevo: { ofertas: 0, precios: 0, modelos: 0, unionesConfirmadas: 0 } });
    expect(await everything()).toBe(before);
  });

  it('si se corta a medias no queda marcado, y repetirlo termina sin duplicar', async () => {
    const matches = module.get(MatchesService);
    const cut = vi.spyOn(matches, 'suggestAll').mockRejectedValueOnce(new Error('corte'));
    await expect(seed.run(folder)).rejects.toThrow('corte');
    cut.mockRestore();
    expect(await owner.auditEvent.count({ where: { tenantId: tenant, action: SEED_FILE_ACTION } })).toBe(0);
    expect(await seed.run(folder)).toMatchObject({ archivos: { cargados: 2 }, nuevo: { ofertas: 0, unionesConfirmadas: 8 }, total: { ofertas: 11, precios: 10, competencias: 4 } });
    expect(await owner.auditEvent.count({ where: { tenantId: tenant, action: SEED_FILE_ACTION } })).toBe(2);
  });

  it('dos órdenes a la vez: una carga y la otra lo encuentra hecho', async () => {
    const runs = await Promise.all([seed.run(folder), seed.run(folder)]);
    expect(runs.map((r) => ('archivos' in r ? r.archivos.cargados : -1)).sort()).toEqual([0, 2]);
    expect(runs[0]).toMatchObject({ total: { ofertas: 11, precios: 10, competencias: 4, ofertasUnidas: 8 } });
    expect(await owner.masterProduct.count({ where: { brand: BRAND } })).toBe(4);
    expect(await owner.auditEvent.count({ where: { tenantId: tenant, action: SEED_FILE_ACTION } })).toBe(2);
  });

  it('con --esperar-tienda une los productos que deja la lectura en curso; si se agota, avisa', async () => {
    const before = process.env.TIODOMIN_BASE_URL;
    process.env.TIODOMIN_BASE_URL = 'https://tienda.example';
    try {
      const connection = await owner.storeConnection.create({ data: { tenantId: tenant, baseUrl: 'https://tienda.example' } });
      const reading = await owner.storeSyncRun.create({ data: { tenantId: tenant, connectionId: connection.id } });
      const late = await seed.run(folder, { waitForStore: true, maxWaitMs: 50, pollMs: 20 });
      expect(late).toMatchObject({ aviso: expect.stringMatching(/tienda/), nuevo: { ofertas: 11, productosUnidos: 0 } });
      const waiting = seed.run(folder, { waitForStore: true, maxWaitMs: 20_000, pollMs: 50 });
      await new Promise((r) => setTimeout(r, 500));
      await owner.tenantProduct.create({ data: { tenantId: tenant, sku: 'T-1', name: `Tóner ${BRAND} 85A` } });
      await owner.storeSyncRun.update({ where: { id: reading.id }, data: { status: 'COMPLETADA', endedAt: new Date() } });
      const done = await waiting;
      expect(done).toMatchObject({ nuevo: { productosUnidos: 1 } });
      expect(done).not.toHaveProperty('aviso');
      // Sin tienda configurada no espera.
      process.env.TIODOMIN_BASE_URL = '';
      expect(await seed.run(folder, { waitForStore: true })).not.toHaveProperty('aviso');
    } finally {
      if (before === undefined) delete process.env.TIODOMIN_BASE_URL;
      else process.env.TIODOMIN_BASE_URL = before;
    }
  });

  it('si falta algo, lo dice y no escribe nada', async () => {
    const fails = async (reason: RegExp) => {
      const before = await everything();
      await expect(seed.run(folder)).rejects.toThrow(reason);
      expect(await everything()).toBe(before);
    };
    const use = await owner.tenantRateUsage.findFirstOrThrow({ where: { tenantId: tenant } });
    await owner.tenantRateUsage.update({ where: { id: use.id }, data: { archivedAt: new Date() } });
    await fails(/tasa de mercado/);
    await owner.tenantRateUsage.update({ where: { id: use.id }, data: { archivedAt: null } });
    await put(PRECIOS, [...REVOLICO, [BRAND, '12A', 9000, 'CUP', ALONE, '2026-09-01', 'Plaza', PHONES[0], '770099']]);
    await fails(/tasa de mercado del 2026-09-01/);
    await put([...PRECIOS, precio('mañana', 'Panel', 10)], REVOLICO);
    await fails(/1 filas con errores/);
    await put(PRECIOS, REVOLICO);
    await writeFile(join(folder, 'z.xlsx'), await buildRevolicoWorkbook(REVOLICO.slice(1)));
    await fails(/dos Excel distintos/);
    await rm(join(folder, 'z.xlsx'));
    await rm(join(folder, 'a.xlsx'));
    await fails(/No se encuentra.*precios de la competencia/);
    await owner.membership.updateMany({ where: { tenantId: tenant }, data: { status: 'DESACTIVADO' } });
    await fails(/no tiene persona dueña/);
  });
});
