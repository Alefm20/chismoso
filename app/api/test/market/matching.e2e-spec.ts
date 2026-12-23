// Emparejar contra Postgres real y la API completa, conectada como chismoso_api: el
// sistema sugiere y decide una persona. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { seenAt } from '../../src/modules/market/offer-price.service.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from '../auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from '../db/helpers.js';
import { agentSession } from '../helpers/agent-session.js';
import { routeAccess } from '../helpers/route-access.js';

const TAG = `s6m${randomUUID().slice(0, 6)}`;
const BRAND = `${TAG}sol`;
type Body = Record<string, any>;

describe('Emparejar (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  const tenants: string[] = [];
  const emails: string[] = [];
  let A: string;
  let B: string;
  let comprasA: string;
  let lecturaA: string;
  let comprasAId: string;
  let comprasB: string;
  let channelA: string;
  let paneles: string;
  let laser: string;
  let m550: string;
  let m450: string;
  let toner: string;

  const http = () => webClient(app);
  const as = (r: request.Test, cookie = comprasA, tenant = A) => r.set('Cookie', cookie).set('X-Tenant-Id', tenant);
  const queue = async (query = '', cookie = comprasA, tenant = A): Promise<Body> => (await as(http().get(`/matches/queue?${query}`), cookie, tenant).expect(200)).body;
  const createOffer = async (title: string, extra: object = {}): Promise<Body> => (await as(http().post('/offers')).send({ channelId: channelA, title, ...extra }).expect(201)).body;
  const suggestionsOf = async (offerId: string) => ((await queue(`offer=${offerId}`)).items[0]?.suggestions ?? []) as Body[];
  const post = (path: string, body: object = {}, cookie = comprasA, tenant = A) => as(http().post(path), cookie, tenant).send(body);
  const code = async (r: request.Test, status: number) => (await r.expect(status)).body.error.code as string;
  const master = async (model: string, categoryId: string, attributes: object, extra: object = {}) =>
    (await owner.masterProduct.create({ data: { brand: BRAND, model, categoryId, attributes, ...extra } })).id;

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    A = (await createTenant(owner, 'EmpA')).id;
    B = (await createTenant(owner, 'EmpB')).id;
    tenants.push(A, B);
    const member = async (tenantId: string, role: 'compras' | 'solo-lectura') => {
      const m = await createMember(owner, tenantId, await templateRoleId(owner, role));
      emails.push(m.email);
      return { id: m.id, cookie: await sessionCookie(m.id) };
    };
    ({ id: comprasAId, cookie: comprasA } = await member(A, 'compras'));
    lecturaA = (await member(A, 'solo-lectura')).cookie;
    comprasB = (await member(B, 'compras')).cookie;
    paneles = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } })).id;
    laser = (await owner.category.findUniqueOrThrow({ where: { path: 'toners/laser' } })).id;
    m550 = await master('SX-550', paneles, { potencia_w: 550 }, { comparableQty: '550', aliases: [`${TAG}-72HPH`] });
    m450 = await master('SX-450', paneles, { potencia_w: 450 }, { comparableQty: '450', aliases: [`${TAG}-72HPH`] });
    toner = await master('85A', laser, { paginas: 1600 }, { comparableQty: '1600' });
    channelA = (await post('/channels', { name: 'Anotadas a mano' }).expect(201)).body.id;
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenants(tenants, emails);
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  it('permisos: ver con ofertas.ver; decidir con ofertas.editar y solo desde la web; ids ajenos, 404', async () => {
    const access = Object.fromEntries(routeAccess(app).filter((r) => /\/matches|\/match$/.test(r.route)).map((r) => [r.route, r.access]));
    expect(access).toEqual({
      'GET /matches/queue': 'ofertas.ver', 'POST /matches/suggest': 'ofertas.editar', 'POST /matches/{id}/confirm': 'ofertas.editar',
      'POST /matches/{id}/reject': 'ofertas.editar', 'POST /offers/{id}/match': 'ofertas.editar',
    });
    const o = await createOffer(`${BRAND} SX-550`);
    const [s] = await suggestionsOf(o.id);
    await queue('', lecturaA);
    // El asistente, con la identidad de quien sí puede en la web.
    const { userId } = await owner.membership.findFirstOrThrow({ where: { tenantId: A, role: { key: 'compras' } } });
    const agent = await agentSession(owner, { id: userId }, A);
    const writes: [string, object][] = [['/matches/suggest', {}], [`/matches/${s.id}/confirm`, {}], [`/matches/${s.id}/reject`, {}], [`/offers/${o.id}/match`, { masterProductId: m550 }]];
    for (const [path, body] of writes) {
      await http().post(path).send(body).expect(401);
      await post(path, body, lecturaA).expect(403);
      await http().post(path).set(agent.headers).send(body).expect(403);
      if (path !== '/matches/suggest') await post(path, body, comprasB, B).expect(404);
    }
    expect((await queue(`offer=${o.id}`, comprasB, B)).total).toBe(0);
    await post('/matches/no-es-un-id/confirm').expect(404);
    await post(`/matches/${randomUUID()}/reject`).expect(404);
    expect(await suggestionsOf(o.id)).toHaveLength(1);
  });

  it('una oferta nueva entra en la cola con su sugerencia y el porqué; ni el modelo exacto se empareja solo', async () => {
    const o = await createOffer(`Panel ${BRAND} SX-550 de 550 W`, { price: '100', currency: 'USD' });
    expect(o).toMatchObject({ match: null, matches: [{ masterProductId: m550, status: 'PENDIENTE' }] });
    const { items } = await queue(`offer=${o.id}`);
    expect(items[0]).toMatchObject({
      offer: { id: o.id, match: null },
      suggestions: [{ masterProductId: m550, method: 'EXACTO', confidence: '0.9700', market: 'energia', categoryPath: 'energia/paneles', comparableQty: '550.0000', comparableUnit: 'USD/W', blocked: [], warnings: [] }],
    });
    expect(items[0].suggestions[0].reasons).toEqual([expect.stringMatching(/marca/), expect.stringMatching(/modelo exacto SX-550/), expect.stringMatching(/550 W/)]);

    const done = await post(`/matches/${items[0].suggestions[0].id}/confirm`).expect(201);
    expect(done.body).toMatchObject({ offerId: o.id, masterProductId: m550, status: 'CONFIRMADO' });
    expect((await queue(`offer=${o.id}`)).total).toBe(0);
    const market = (await as(http().get(`/products/${m550}/market`)).expect(200)).body;
    expect(market.sellers.flatMap((s: Body) => s.offers.map((x: Body) => x.id))).toContain(o.id);
    expect(await owner.offerProductMatch.findUnique({ where: { id: done.body.id } })).toMatchObject({ decidedBy: comprasAId, decidedAt: expect.any(Date) });
    expect(await owner.auditEvent.findFirst({ where: { entityId: done.body.id } })).toMatchObject({
      tenantId: A, action: 'ofertas.emparejar.confirmar', entityType: 'offer_product_match', userId: comprasAId, before: { status: 'PENDIENTE' }, after: { status: 'CONFIRMADO', offerId: o.id },
    });
  });

  it('la cola enseña una batería por kWh, no por W (RULE-025)', async () => {
    const baterias = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/baterias' } })).id;
    const battery = await master('LB-5120', baterias, { potencia_w: 2500, capacidad_kwh: 5.12 }, { comparableQty: '2500' });
    const o = await createOffer(`Batería ${BRAND} LB-5120`);
    expect(await suggestionsOf(o.id)).toMatchObject([{ masterProductId: battery, comparableQty: '5.1200', comparableUnit: 'USD/kWh' }]);
  });

  it('medida, mercado y condición: no se sugiere lo que no es equivalente, ni se puede elegir a mano', async () => {
    const o = await createOffer(`Panel ${BRAND} ${TAG}-72HPH 450 W`);
    expect((await suggestionsOf(o.id)).map((s) => s.masterProductId)).toEqual([m450]);
    const res = await post(`/offers/${o.id}/match`, { masterProductId: m550 }).expect(422);
    expect(res.body.error).toMatchObject({ code: 'MATCH_NOT_EQUIVALENT', details: { issues: [expect.stringMatching(/450 W.*550 W/)] } });
    const used = await createOffer(`${BRAND} 85A`, { condition: 'Recargado' });
    expect(await suggestionsOf(used.id)).toEqual([]);
    expect((await queue(`offer=${used.id}&suggested=false`)).total).toBe(1);
    const other = await createOffer(`${BRAND} 85A`, { categoryId: paneles });
    expect(await suggestionsOf(other.id)).toEqual([]);
    expect(await code(post(`/offers/${other.id}/match`, { masterProductId: toner }), 422)).toBe('MATCH_NOT_EQUIVALENT');
  });

  it('lo rechazado no se vuelve a proponer, aunque se busque de nuevo; una persona sí puede elegirlo', async () => {
    const o = await createOffer(`${BRAND} SX-550`);
    const [s] = await suggestionsOf(o.id);
    await post(`/matches/${s.id}/reject`).expect(201);
    expect(await code(post(`/matches/${s.id}/reject`), 409)).toBe('MATCH_NOT_PENDING');
    expect(await code(post(`/matches/${s.id}/confirm`), 409)).toBe('MATCH_NOT_PENDING');
    await post('/matches/suggest').expect(201);
    expect(await suggestionsOf(o.id)).toEqual([]);
    const chosen = await post(`/offers/${o.id}/match`, { masterProductId: m550 }).expect(201);
    expect(chosen.body).toMatchObject({ status: 'CONFIRMADO', method: 'MANUAL', confidence: '1.0000' });
    // Repetirlo no cambia nada ni deja otro registro.
    await post(`/offers/${o.id}/match`, { masterProductId: m550 }).expect(201);
    expect(await owner.auditEvent.count({ where: { entityId: chosen.body.id, action: 'ofertas.emparejar.elegir' } })).toBe(1);
  });

  it('un solo producto por oferta: cambiarlo hay que pedirlo, y el anterior queda descartado', async () => {
    const o = await createOffer(`Panel ${BRAND} ${TAG}-72HPH`);
    const list = await suggestionsOf(o.id);
    expect(list.map((s) => s.masterProductId)).toEqual(expect.arrayContaining([m450, m550]));
    const [first, second] = list;
    await post(`/matches/${first.id}/confirm`).expect(201);
    expect(await code(post(`/matches/${second.id}/confirm`), 409)).toBe('MATCH_EXISTS');
    expect(await code(post(`/offers/${o.id}/match`, { masterProductId: second.masterProductId }), 409)).toBe('MATCH_EXISTS');
    await post(`/offers/${o.id}/match`, { masterProductId: second.masterProductId, replace: true }).expect(201);
    const rows = await owner.offerProductMatch.findMany({ where: { offerId: o.id } });
    expect(Object.fromEntries(rows.map((r) => [r.masterProductId, r.status]))).toEqual({ [first.masterProductId]: 'RECHAZADO', [second.masterProductId]: 'CONFIRMADO' });
    expect(await code(post(`/offers/${o.id}/match`, { masterProductId: randomUUID() }), 422)).toBe('MASTER_INVALID');
  });

  it('confirmar y rechazar a la vez: vale la primera; confirmar dos a la vez deja uno', async () => {
    for (let i = 0; i < 8; i++) {
      const o = await createOffer(`Panel ${BRAND} ${TAG}-72HPH ${i}`);
      const [a, b] = await suggestionsOf(o.id);
      const paths = i % 2 ? [`/matches/${a.id}/confirm`, `/matches/${a.id}/reject`] : [`/matches/${a.id}/confirm`, `/matches/${b.id}/confirm`];
      const statuses = (await Promise.all(paths.map((p) => post(p)))).map((r) => r.status);
      expect([...statuses].sort((x, y) => x - y)).toEqual([201, 409]);
      const rows = await owner.offerProductMatch.findMany({ where: { offerId: o.id } });
      const state = rows.find((r) => r.id === a.id)!.status;
      if (i % 2) expect(state).toBe(statuses[0] === 201 ? 'CONFIRMADO' : 'RECHAZADO');
      expect(rows.filter((r) => r.status === 'CONFIRMADO')).toHaveLength(i % 2 && statuses[0] !== 201 ? 0 : 1);
    }
  });

  it('buscar de nuevo: aparece el producto añadido después y se quita lo que ya no vale', async () => {
    const o = await createOffer(`Panel ${BRAND} NX-700 700 W`);
    expect(await suggestionsOf(o.id)).toEqual([]);
    const nx = await master('NX-700', paneles, { potencia_w: 700 });
    expect((await post('/matches/suggest').expect(201)).body).toMatchObject({ created: 1, removed: 0 });
    const [s] = await suggestionsOf(o.id);
    expect(s.masterProductId).toBe(nx);
    // Repetirlo no hace nada; el producto cambia de medida y la sugerencia deja de valer.
    expect((await post('/matches/suggest').expect(201)).body).toMatchObject({ created: 0, removed: 0 });
    await owner.masterProduct.update({ where: { id: nx }, data: { attributes: { potencia_w: 710 } } });
    expect((await suggestionsOf(o.id))[0].blocked).toEqual([expect.stringMatching(/700 W.*710 W/)]);
    expect(await code(post(`/matches/${s.id}/confirm`), 422)).toBe('MATCH_NOT_EQUIVALENT');
    expect((await post('/matches/suggest').expect(201)).body).toMatchObject({ created: 0, removed: 1 });
    expect(await owner.auditEvent.count({ where: { tenantId: A, action: 'ofertas.emparejar.sugerir' } })).toBe(2);
    await owner.masterProduct.update({ where: { id: nx }, data: { archivedAt: new Date() } });
    expect(await code(post(`/offers/${o.id}/match`, { masterProductId: nx }), 422)).toBe('MASTER_INVALID');
  });

  it('miles de ofertas y productos: buscar y paginar en poco tiempo, sin repetir ni saltar', async () => {
    const N = 5000;
    // Con las estadísticas de antes de la carga, como justo después de importar: es cuando Postgres elige mal.
    await owner.$executeRawUnsafe('ANALYZE offer, offer_product_match, master_product');
    const marks = Array.from({ length: N }, (_, i) => `${BRAND}${i % 40}`);
    await owner.masterProduct.createMany({ data: marks.map((brand, i) => ({ brand, model: `MX-${i}`, categoryId: paneles, attributes: { potencia_w: 300 + (i % 60) * 10 } })) });
    const channel = await owner.sourceChannel.create({ data: { tenantId: B, name: 'Volumen', baseUrl: `importacion:${TAG}`, type: 'IMPORTACION' } });
    await owner.offer.createMany({
      data: marks.map((brand, i) => ({ tenantId: B, channelId: channel.id, externalId: `v${i}`, title: `Panel ${brand} MX-${i} ${300 + (i % 60) * 10} W`, firstSeenAt: seenAt('2026-12-01'), lastSeenAt: seenAt('2026-12-01') })),
    });
    const timed = async <T>(label: string, fn: () => Promise<T>) => {
      const from = Date.now();
      const r = await fn();
      console.info(`${label}: ${Date.now() - from} ms`);
      return { r, ms: Date.now() - from };
    };
    const found = await timed(`sugerir ${N} ofertas contra ${N} productos`, () => post('/matches/suggest', {}, comprasB, B).expect(201));
    expect(found.r.body).toEqual({ offers: N, created: N, removed: 0 });
    // Con las sugerencias ya puestas y las estadísticas sin actualizar, repetirlo pasaba de 15 s.
    const again = await timed('sugerir otra vez', () => post('/matches/suggest', {}, comprasB, B).expect(201));
    expect(again.r.body).toEqual({ offers: N, created: 0, removed: 0 });
    expect(again.ms).toBeLessThan(5000);
    const first = await timed('primera página de la cola', () => queue('pageSize=100', comprasB, B));
    const last = await timed('última página de la cola', () => queue('pageSize=100&page=50', comprasB, B));
    expect(first.r.total).toBe(N);
    const ids = [...first.r.items, ...(await queue('pageSize=100&page=2', comprasB, B)).items, ...last.r.items].map((i: Body) => i.offer.id);
    expect(new Set(ids).size).toBe(300);
    expect(Math.max(first.ms, last.ms)).toBeLessThan(1000);
    expect((await queue(`q=${encodeURIComponent('mx-4321 panel')}`, comprasB, B)).total).toBe(1);
    expect((await queue('q=%25', comprasB, B)).total).toBe(0);
    expect((await queue('market=toners', comprasB, B)).total).toBe(0);
    expect((await queue(`market=energia&channel=${channel.id}`, comprasB, B)).total).toBe(N);
  }, 120_000);
});
