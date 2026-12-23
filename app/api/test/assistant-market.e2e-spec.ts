// S6-E: el asistente propone competencias, ofertas y uniones, y una persona las confirma. API
// real, conectada como chismoso_api, con el token que recibiría el plugin.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';

type Person = { id: string; cookie: string; tenantId: string };
const TAG = `s6e${randomUUID().slice(0, 6)}`;

describe('El asistente propone en el mercado (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let mia: string;
  let otra: string;
  let model: { id: string; model: string };
  const emails: string[] = [];
  let ana: Person;
  let compras: Person;
  let ventas: Person;
  let dora: Person;

  const person = async (role: 'dueno' | 'compras' | 'ventas', tenantId: string): Promise<Person> => {
    const u = await createMember(owner, tenantId, await templateRoleId(owner, role));
    emails.push(u.email);
    return { id: u.id, cookie: await sessionCookie(u.id), tenantId };
  };
  const as = (p: Person) => webClient(app).set('Cookie', p.cookie);
  const agent = async (p: Person) => request.agent(app.getHttpServer()).set((await agentSession(owner, p, p.tenantId, { scope: 'competitors' })).headers);
  const propose = async (p: Person, tool: string, params: object) => (await agent(p)).post('/assistant/proposals').send({ tool, params });
  const confirm = async (p: Person, id: string) => (await as(p).post(`/assistant/proposals/${id}/confirm`).expect(200)).body;
  const actions = async (id: string) => (await owner.auditEvent.findMany({ where: { proposalId: id, action: { not: { startsWith: 'assistant.' } } }, orderBy: { occurredAt: 'asc' } })).map((e) => e.action);
  const newCompetitor = async (p: Person, over: object = {}) => (await as(p).post('/competitors').send({ name: `Tienda ${randomUUID().slice(0, 6)}`, ...over }).expect(201)).body;

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    [mia, otra] = [(await createTenant(owner, 'MercadoMia')).id, (await createTenant(owner, 'MercadoAjena')).id];
    [ana, compras, ventas, dora] = [await person('dueno', mia), await person('compras', mia), await person('ventas', mia), await person('dueno', otra)];
    const paneles = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } })).id;
    model = await owner.masterProduct.create({ data: { categoryId: paneles, brand: `${TAG}solar`, model: 'SX-550', attributes: { potencia_w: 550 }, comparableQty: '550' } });
  });
  afterAll(async () => {
    if (owner) {
      await cleanupTenants([mia, otra].filter(Boolean), emails);
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  it('competencia: la tarjeta enseña la ficha, nada se guarda antes y no se repite', async () => {
    const name = `Solar ${TAG}`;
    const res = await propose(compras, 'create_competitor', { name, website: `https://www.${TAG}.example`, province: 'La Habana', categories: ['Paneles'] });
    expect(res.status).toBe(201);
    expect(res.body.waitsFor).toBe('approver');
    expect(res.body.summary).toBe(`Añadir la competencia «${name}» · Web: https://www.${TAG}.example · Provincia: «La Habana» · Qué vende: «Paneles»`);
    expect(await owner.competitor.count({ where: { name } })).toBe(0);
    expect(await confirm(ana, res.body.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    expect(await owner.competitor.findFirst({ where: { name } })).toMatchObject({ tenantId: mia });
    expect(await actions(res.body.id)).toEqual(['competidores.crear']);

    for (const params of [{ name: name.toUpperCase() }, { name: 'Otra', website: `https://${TAG}.example/tienda` }]) {
      const again = await propose(compras, 'create_competitor', params);
      expect([again.status, again.body.message]).toEqual([409, expect.stringContaining(name)]);
    }
    // En otra empresa ese nombre es libre, y no se sabe que aquí existe.
    expect((await propose(dora, 'create_competitor', { name })).status).toBe(201);
  });

  it('cambiar la ficha: antes → después; si cambió entretanto, no guarda', async () => {
    const c = await newCompetitor(ana, { province: 'Matanzas' });
    const params = { competitorId: c.id, province: 'Holguín', brands: ['Felicity'] };
    const res = await propose(compras, 'update_competitor', params);
    expect(res.body.summary).toBe(`Cambiar la competencia «${c.name}» · Provincia: «Matanzas» → «Holguín» · Marcas: sin dato → «Felicity»`);
    await as(ana).patch(`/competitors/${c.id}`).send({ province: 'Granma' }).expect(200);
    expect(await confirm(ana, res.body.id)).toMatchObject({ status: 'FAILED' });
    expect(await owner.competitor.findUnique({ where: { id: c.id } })).toMatchObject({ province: 'Granma', brands: [] });
    const again = await propose(compras, 'update_competitor', params);
    expect(await confirm(ana, again.body.id)).toMatchObject({ status: 'CONFIRMED' });
    expect((await propose(compras, 'update_competitor', params)).status).toBe(409);
    expect((await propose(dora, 'update_competitor', params)).status).toBe(404);
  });

  it('no admite contactos ni vendedores', async () => {
    const c = await newCompetitor(ana);
    const phone = '+53 5 234 5678';
    for (const [tool, params] of [
      ['create_competitor', { name: 'X', phone }],
      ['update_competitor', { competitorId: c.id, contacts: [{ phone }] }],
      ['create_offer', { title: 'Panel', price: '10', currency: 'USD', sellerPhone: phone }],
      ['create_offer', { title: 'Panel', price: '10', currency: 'USD', sellerName: 'Pepe' }],
    ] as const) expect([tool, (await propose(ana, tool, params)).status]).toEqual([tool, 400]);
    const res = await propose(ana, 'create_offer', { title: `Panel, llamar al ${phone}`, price: '10', currency: 'USD' });
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toMatch(/234/);
  });

  it('oferta y unión: se anota con su precio en el historial y se une al confirmar', async () => {
    const c = await newCompetitor(ana);
    const title = `Panel ${TAG}solar SX-550 550W`;
    const res = await propose(compras, 'create_offer', { title, price: '95.5', currency: 'usd', date: '2026-12-10', competitorId: c.id });
    expect(res.status).toBe(201);
    expect(res.body.summary).toContain(`Anotar la oferta «${title}» · Precio: 95.50 USD · Fecha: 2026-12-10 · Competencia: «${c.name}» · Canal: «Anotadas a mano» (se crea)`);
    expect(await owner.offer.count({ where: { tenantId: mia } })).toBe(0);
    expect(await owner.sourceChannel.count({ where: { tenantId: mia } })).toBe(0);
    expect(await confirm(ana, res.body.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    expect((await actions(res.body.id)).sort()).toEqual(['canales.crear', 'ofertas.crear']);
    const offer = await owner.offer.findFirstOrThrow({ where: { tenantId: mia, title }, include: { priceHistory: true } });
    expect(offer.priceHistory.map((h) => h.amount.toFixed(2))).toEqual(['95.50']);
    // El mismo título otra vez: se avisa.
    expect((await propose(compras, 'create_offer', { title, price: '90', currency: 'USD' })).body.summary).toContain('ya hay una oferta con ese título');

    const match = await propose(compras, 'match_offer', { offerId: offer.id, modelId: model.id });
    expect(match.body.summary).toContain(`Unir la oferta «${title}» con «${TAG}solar SX-550»`);
    expect(match.body.summary).toContain('Coincide: ');
    expect(await owner.offerProductMatch.count({ where: { offerId: offer.id, status: 'CONFIRMADO' } })).toBe(0);
    expect(await confirm(ana, match.body.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    expect(await owner.offerProductMatch.findMany({ where: { offerId: offer.id } })).toMatchObject([{ status: 'CONFIRMADO', masterProductId: model.id, decidedBy: ana.id }]);
    expect(await actions(match.body.id)).toEqual(['ofertas.emparejar.confirmar']);
    expect((await propose(compras, 'match_offer', { offerId: offer.id, modelId: model.id })).status).toBe(409);
    expect((await propose(dora, 'match_offer', { offerId: offer.id, modelId: model.id })).status).toBe(404);
  });

  it('una oferta ambigua, a cero o en un canal que se lee solo no se propone', async () => {
    const web = await owner.sourceChannel.create({ data: { tenantId: mia, name: 'Web', baseUrl: `https://${TAG}.example`, type: 'COMPETIDOR', status: 'ACTIVO' } });
    const ok = { title: 'Panel', price: '10', currency: 'USD' };
    for (const [over, status] of [[{ price: '1.234' }, 400], [{ price: '0' }, 400], [{ currency: undefined }, 400], [{ channelId: web.id }, 422], [{ competitorId: randomUUID() }, 422]] as const) {
      expect([over, (await propose(ana, 'create_offer', { ...ok, ...over })).status]).toEqual([over, status]);
    }
  });

  it('Ventas no propone competencias, y el asistente no lee contactos ni vendedores aunque la persona pueda', async () => {
    expect((await propose(ventas, 'create_competitor', { name: 'X' })).status).toBe(403);
    const c = await newCompetitor(ana);
    const a = await agent(ana);
    await a.get(`/competitors/${c.id}`).expect(200);
    await a.get(`/competitors/${c.id}/contacts`).expect(403);
    await a.post('/competitors').send({ name: 'X' }).expect(403);
  });
});
