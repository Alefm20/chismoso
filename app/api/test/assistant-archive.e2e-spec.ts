// X1: el asistente propone editar, archivar y recuperar; una persona confirma. Cada tool, de
// punta a punta: tarjeta → fila → auditoría → pasada del cerebro → nodo. API real como chismoso_api.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { toolsFor } from '../src/modules/assistant/scopes/scope-registry.js';
import type { ScopeKey } from '../src/modules/assistant/scopes/scope-keys.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';

type Person = { id: string; cookie: string; tenantId: string };
const TAG = `x1${randomUUID().slice(0, 6)}`;
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('El asistente edita, archiva y recupera (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let ledger: KnowledgeLedger;
  let mia: string;
  let otra: string;
  let master: string;
  let other: string;
  const emails: string[] = [];
  let ana: Person; // Dueño
  let bea: Person; // Compras: propone, no aprueba
  let sol: Person; // solo lectura con el chat
  let apr: Person; // aprueba, pero no edita nada
  let dora: Person; // Dueño de otra empresa

  const member = async (tenantId: string, roleId: string): Promise<Person> => {
    const u = await createMember(owner, tenantId, roleId);
    emails.push(u.email);
    return { id: u.id, cookie: await sessionCookie(u.id), tenantId };
  };
  const role = (key: string, permissions: string[]) =>
    owner.role.create({ data: { tenantId: mia, key, name: key, permissions: { create: permissions.map((k) => ({ permission: { connect: { key: k } } })) } } });
  const as = (p: Person) => webClient(app).set('Cookie', p.cookie);
  const agent = async (p: Person) => request.agent(app.getHttpServer()).set((await agentSession(owner, p, p.tenantId, { scope: 'all' })).headers);
  const propose = async (p: Person, tool: string, params: object) => (await agent(p)).post('/assistant/proposals').send({ tool, params });
  const card = async (p: Person, tool: string, params: object) => {
    const res = await propose(p, tool, params);
    expect([tool, res.status, res.body.message]).toEqual([tool, 201, undefined]);
    return res.body as { id: string; summary: string; waitsFor: string };
  };
  const confirm = async (p: Person, id: string) => (await as(p).post(`/assistant/proposals/${id}/confirm`).expect(200)).body;
  /** Propone Bea y confirma Ana. Devuelve la tarjeta y las acciones auditadas. */
  const run = async (tool: string, params: object) => {
    const c = await card(bea, tool, params);
    expect(await confirm(ana, c.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    const events = await owner.auditEvent.findMany({ where: { proposalId: c.id, action: { not: { startsWith: 'assistant.' } } }, orderBy: { occurredAt: 'asc' } });
    return { ...c, events, actions: events.map((e) => `${e.action} ${e.entityType} ${e.entityId}`) };
  };
  const brain = async () => {
    while ((await ledger.ingestAudit(mia)) > 0);
    expect((await ledger.processPending(mia)).failed).toBe(0);
  };
  const node = (refEntityId: string, type?: string) => owner.knowledgeNode.findFirst({ where: { tenantId: mia, refEntityId, ...(type ? { type } : {}) } });

  const competitor = (tenantId = mia, over: object = {}) => owner.competitor.create({ data: { tenantId, name: `Tienda ${TAG} ${randomUUID().slice(0, 4)}`, ...over } });
  const channel = (tenantId = mia, over: object = {}) =>
    owner.sourceChannel.create({ data: { tenantId, name: `Canal ${TAG}`, baseUrl: `https://${randomUUID().slice(0, 8)}.example`, type: 'COMPETIDOR', status: 'ACTIVO', dailyHour: 6, ...over } });
  const recipe = (channelId: string) =>
    owner.strategy.create({ data: { tenantId: mia, channelId, version: 1, json: {}, createdBy: 'AGENTE', status: 'APROBADA', isActive: true, approvedBy: ana.id, approvedAt: new Date() } });
  /** Con dos precios que cambian más del 5 %: deja un PRICE_EVENT en el cerebro. */
  const offer = async (tenantId = mia, over: { channelId?: string; competitorId?: string } = {}) => {
    const channelId = over.channelId ?? (await channel(tenantId)).id;
    const o = await owner.offer.create({
      data: { tenantId, channelId, competitorId: over.competitorId, externalId: randomUUID(), title: `Panel ${TAG} 550W`, currentPrice: '120', currency: 'USD', currentPriceUsd: '120', confidence: 'CONFIRMADO', firstSeenAt: day('2026-12-01'), lastSeenAt: day('2026-12-05') },
    });
    for (const [date, amount] of [['2026-12-01', '100'], ['2026-12-05', '120']]) await owner.offerPriceHistory.create({ data: { tenantId, offerId: o.id, amount, currency: 'USD', amountUsd: amount, date: day(date) } });
    return o;
  };
  const product = (tenantId = mia, over: object = {}) => owner.tenantProduct.create({ data: { tenantId, sku: `${TAG}-${randomUUID().slice(0, 6)}`, name: `Producto ${TAG}`, ...over } });
  const memory = (over: object = {}) =>
    owner.knowledgeNode.create({ data: { tenantId: mia, type: 'Preference', key: `preference:${randomUUID()}`, label: `Dato ${TAG} ${randomUUID().slice(0, 4)}`, layer: 'SEMANTIC', status: 'CONFIRMED', origin: 'AGENT', userId: bea.id, ...over } });

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    ledger = app.get(KnowledgeLedger);
    [mia, otra] = [(await createTenant(owner, 'ArchivaMia')).id, (await createTenant(owner, 'ArchivaAjena')).id];
    const reads = ['competidores.ver', 'catalogo.ver', 'ofertas.ver', 'canales.ver', 'ejecuciones.ver', 'cerebro.ver', 'ia.usar'];
    ana = await member(mia, await templateRoleId(owner, 'dueno'));
    bea = await member(mia, (await role('edita', [...reads, 'competidores.editar', 'catalogo.editar', 'ofertas.editar', 'canales.gestionar'])).id);
    sol = await member(mia, (await role('lee', reads.filter((k) => k !== 'cerebro.ver'))).id);
    apr = await member(mia, (await role('aprueba', [...reads, 'ia.aprobar'])).id);
    dora = await member(otra, await templateRoleId(owner, 'dueno'));
    const categoryId = (await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } })).id;
    [master, other] = await Promise.all(['SX-1', 'SX-2'].map(async (model) => (await owner.masterProduct.create({ data: { categoryId, brand: `${TAG}sol`, model, attributes: {} } })).id));
  });
  afterAll(async () => {
    if (owner) {
      await cleanupTenants([mia, otra].filter(Boolean), emails);
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  // ---------- Archivar y recuperar ----------
  it('competencia: dice sus ofertas y canales; el nodo queda obsoleto y vuelve al recuperarla', async () => {
    const c = await competitor();
    const ch = await channel(mia, { competitorId: c.id });
    await offer(mia, { channelId: ch.id, competitorId: c.id });
    await as(ana).patch(`/competitors/${c.id}`).send({ province: 'Granma' }).expect(200);
    await brain();
    expect(await node(c.id)).toMatchObject({ type: 'COMPETITOR', status: 'CONFIRMED' });

    const gone = await run('propose_archive_competitor', { competitorId: c.id, action: 'archivar' });
    expect(gone.summary).toContain(`Archivar la competencia «${c.name}» · Tiene 1 oferta y 1 canal`);
    expect(gone.summary).toContain('se puede recuperar');
    expect(gone.actions).toEqual([`competidores.archivar competitor ${c.id}`]);
    expect((await owner.competitor.findUniqueOrThrow({ where: { id: c.id } })).archivedAt).not.toBeNull();
    await brain();
    expect(await node(c.id)).toMatchObject({ status: 'OBSOLETE' });
    expect((await propose(bea, 'propose_archive_competitor', { competitorId: c.id, action: 'archivar' })).status).toBe(409);

    const back = await run('propose_archive_competitor', { competitorId: c.id, action: 'recuperar' });
    expect(back.actions).toEqual([`competidores.editar competitor ${c.id}`]);
    expect((await owner.competitor.findUniqueOrThrow({ where: { id: c.id } })).archivedAt).toBeNull();
    await brain();
    expect(await node(c.id)).toMatchObject({ status: 'CONFIRMED', validTo: null });
    expect((await propose(bea, 'propose_archive_competitor', { competitorId: c.id, action: 'recuperar' })).status).toBe(409);
  });

  it('producto: archivar y recuperar', async () => {
    const p = await product(mia, { masterProductId: master });
    const o = await offer();
    await owner.offerProductMatch.create({ data: { tenantId: mia, offerId: o.id, masterProductId: master, method: 'MANUAL', confidence: '1', status: 'CONFIRMADO' } });
    const gone = await run('propose_archive_product', { productId: p.id, action: 'archivar' });
    expect(gone.summary).toContain(`Archivar el producto «${p.name}» · SKU: ${p.sku}`);
    expect(gone.summary).toContain('1 oferta unida a su marca y modelo');
    expect(gone.actions).toEqual([`catalogo.sku.archivar tenant_product ${p.id}`]);
    const list = await (await agent(bea)).get('/products?archived=true').expect(200);
    expect(list.body.items).toMatchObject([{ id: p.id }]);
    await run('propose_archive_product', { productId: p.id, action: 'recuperar' });
    await brain();
    expect(await node(p.id)).toMatchObject({ type: 'PRODUCT', status: 'CONFIRMED' });
    await run('propose_archive_product', { productId: p.id, action: 'archivar' });
    await brain();
    expect(await node(p.id)).toMatchObject({ status: 'OBSOLETE' });
    const back = await run('propose_archive_product', { productId: p.id, action: 'recuperar' });
    expect(back.actions).toEqual([`catalogo.sku.editar tenant_product ${p.id}`]);
    expect((await owner.tenantProduct.findUniqueOrThrow({ where: { id: p.id } })).archivedAt).toBeNull();
    await brain();
    expect(await node(p.id)).toMatchObject({ status: 'CONFIRMED' });
  });

  it('oferta: conserva su historial; sus cambios de precio salen del cerebro y vuelven', async () => {
    const c = await competitor();
    const o = await offer(mia, { competitorId: c.id });
    await as(ana).patch(`/offers/${o.id}`).send({ note: 'vista en la tienda' }).expect(200);
    await brain();
    expect(await node(o.id, 'PRICE_EVENT')).toMatchObject({ status: 'CONFIRMED' });

    const gone = await run('propose_archive_offer', { offerId: o.id, action: 'archivar' });
    expect(gone.summary).toContain(`Archivar la oferta «${o.title}» · Precio: 120 USD · Competencia: «${c.name}»`);
    expect(gone.summary).toContain('2 precios');
    expect(gone.actions).toEqual([`ofertas.archivar offer ${o.id}`]);
    expect(gone.events[0]).toMatchObject({ before: { archivedAt: null }, after: { archivedAt: expect.any(String) } });
    expect(await owner.offerPriceHistory.count({ where: { offerId: o.id } })).toBe(2);
    const a = await agent(bea);
    expect((await a.get('/offers?pageSize=100').expect(200)).body.items.map((i: { id: string }) => i.id)).not.toContain(o.id);
    expect((await a.get('/offers?archived=true').expect(200)).body.items).toMatchObject([{ id: o.id, archivedAt: expect.any(String) }]);
    await brain();
    expect(await node(o.id, 'PRICE_EVENT')).toMatchObject({ status: 'OBSOLETE' });

    const back = await run('propose_archive_offer', { offerId: o.id, action: 'recuperar' });
    expect(back.actions).toEqual([`ofertas.editar offer ${o.id}`]);
    expect(await owner.offer.findUniqueOrThrow({ where: { id: o.id } })).toMatchObject({ archivedAt: null });
    await brain();
    expect(await node(o.id, 'PRICE_EVENT')).toMatchObject({ status: 'CONFIRMED' });
  });

  it('canal: archivarlo cancela la lectura pedida y no se vuelve a poner en cola; al recuperarlo sigue como estaba', async () => {
    const c = await competitor(mia, { health: 'ROTO' });
    const ch = await channel(mia, { competitorId: c.id, health: 'ROTO' });
    await recipe(ch.id);
    await offer(mia, { channelId: ch.id });
    const pending = (await as(ana).post(`/channels/${ch.id}/runs`).expect(201)).body;
    await brain();
    expect(await node(ch.id)).toMatchObject({ type: 'CHANNEL', status: 'CONFIRMED' });

    const gone = await run('propose_archive_channel', { channelId: ch.id, action: 'archivar' });
    expect(gone.summary).toContain(`Archivar el canal «${ch.name}»`);
    expect(gone.summary).toContain('Tiene 1 oferta');
    expect(gone.actions).toContain(`canales.archivar source_channel ${ch.id}`);
    expect((await owner.sourceChannel.findUniqueOrThrow({ where: { id: ch.id } })).archivedAt).not.toBeNull();
    expect(await owner.scrapeRun.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: 'CANCELADA' });
    // La salud de la competencia es la de sus canales en uso.
    expect((await owner.competitor.findUniqueOrThrow({ where: { id: c.id } })).health).toBeNull();
    await as(ana).post(`/channels/${ch.id}/runs`).expect(404);
    const a = await agent(bea);
    expect((await a.get('/channels').expect(200)).body.map((x: { id: string }) => x.id)).not.toContain(ch.id);
    expect((await a.get('/channels?archived=true').expect(200)).body).toMatchObject([{ id: ch.id, nextRunAt: null, archivedAt: expect.any(String) }]);
    await brain();
    expect(await node(ch.id)).toMatchObject({ status: 'OBSOLETE' });

    const back = await run('propose_archive_channel', { channelId: ch.id, action: 'recuperar' });
    expect(back.summary).toContain('Estado: en marcha');
    expect(back.actions).toEqual([`canales.editar source_channel ${ch.id}`]);
    expect(await owner.sourceChannel.findUniqueOrThrow({ where: { id: ch.id } })).toMatchObject({ archivedAt: null, status: 'ACTIVO', dailyHour: 6 });
    await brain();
    expect(await node(ch.id)).toMatchObject({ status: 'CONFIRMED' });
  });

  // ---------- Editar ----------
  it('editar una oferta: antes → después; el precio nuevo entra en el historial y en el cerebro', async () => {
    const o = await offer();
    const done = await run('propose_offer_update', { offerId: o.id, price: '90', currency: 'USD', date: '2026-12-10', available: false, note: 'rebaja' });
    expect(done.summary).toBe(`Cambiar la oferta «${o.title}» · Precio: 120 USD → 90 USD, visto el 2026-12-10 · Disponible: sí → no · Nota: sin dato → «rebaja»`);
    expect(done.actions).toEqual([`ofertas.editar offer ${o.id}`]);
    const saved = await owner.offer.findUniqueOrThrow({ where: { id: o.id }, include: { priceHistory: { orderBy: { date: 'asc' } } } });
    expect(saved).toMatchObject({ available: false, note: 'rebaja' });
    expect(saved.priceHistory.map((h) => h.amount.toString())).toEqual(['100', '120', '90']);
    await brain();
    const events = await owner.knowledgeNode.findMany({ where: { tenantId: mia, type: 'PRICE_EVENT', refEntityId: o.id, status: 'CONFIRMED' } });
    expect(events.map((e) => (e.value as { cambioPct: string }).cambioPct).sort()).toEqual(['-25.0', '20.0']);

    expect((await propose(bea, 'propose_offer_update', { offerId: o.id, available: false })).status).toBe(409);
    for (const bad of [{}, { price: '1.234', currency: 'USD' }, { price: '0', currency: 'USD' }, { sellerPhone: '+53 5 234 5678' }, { currency: 'USD' }]) {
      expect([bad, (await propose(bea, 'propose_offer_update', { offerId: o.id, ...bad })).status]).toEqual([bad, 400]);
    }
    // Con fecha atrasada la tarjeta dice que el vigente no cambia.
    expect((await card(bea, 'propose_offer_update', { offerId: o.id, price: '95', currency: 'USD', date: '2026-12-03' })).summary).toContain('el precio vigente no cambia');
  });

  it('editar un canal: pausar, reanudar y cambiar la hora', async () => {
    const ch = await channel();
    const params = { channelId: ch.id, status: 'PAUSADO', dailyHour: 9 };
    const done = await run('propose_channel_update', params);
    expect(done.summary).toContain(`Cambiar el canal «${ch.name}» · Estado: en marcha → en pausa · Hora diaria: 6:00 → 9:00`);
    expect(done.actions).toEqual([`canales.editar source_channel ${ch.id}`]);
    expect(await owner.sourceChannel.findUniqueOrThrow({ where: { id: ch.id } })).toMatchObject({ status: 'PAUSADO', dailyHour: 9 });
    await brain();
    expect(await node(ch.id)).toMatchObject({ status: 'CONFIRMED', value: { estado: 'PAUSADO' } });
    expect((await propose(bea, 'propose_channel_update', params)).status).toBe(409);
    // Sin receta aprobada no se activa.
    expect((await propose(bea, 'propose_channel_update', { channelId: ch.id, status: 'ACTIVO' })).status).toBe(409);
    await recipe(ch.id);
    await run('propose_channel_update', { channelId: ch.id, status: 'ACTIVO', dailyHour: null });
    expect(await owner.sourceChannel.findUniqueOrThrow({ where: { id: ch.id } })).toMatchObject({ status: 'ACTIVO', dailyHour: null });
  });

  it('rechazar una unión sugerida: no se une y el cerebro no las relaciona', async () => {
    const o = await offer();
    const match = await owner.offerProductMatch.create({ data: { tenantId: mia, offerId: o.id, masterProductId: other, method: 'EXACTO', confidence: '0.9', status: 'PENDIENTE' } });
    const done = await run('propose_match_rejection', { offerId: o.id, modelId: other });
    expect(done.summary).toContain(`Rechazar que la oferta «${o.title}» sea «${TAG}sol SX-2»`);
    expect(done.actions).toEqual([`ofertas.emparejar.rechazar offer_product_match ${match.id}`]);
    expect(await owner.offerProductMatch.findUniqueOrThrow({ where: { id: match.id } })).toMatchObject({ status: 'RECHAZADO', decidedBy: ana.id });
    await brain();
    expect(await owner.knowledgeEvent.count({ where: { tenantId: mia, processedAt: { not: null }, payload: { path: ['entityId'], equals: match.id } } })).toBe(1);
    expect(await owner.knowledgeNode.count({ where: { tenantId: mia, refEntityId: other, status: { not: 'OBSOLETE' } } })).toBe(0);
    expect((await propose(bea, 'propose_match_rejection', { offerId: o.id, modelId: other })).status).toBe(409);
    expect((await propose(bea, 'propose_match_rejection', { offerId: o.id, modelId: master })).status).toBe(404);
  });

  // ---------- Memoria ----------
  it('memoria: corregir y archivar un dato compartido', async () => {
    const n = await memory();
    const fixed = await run('propose_knowledge_update', { nodeId: n.id, action: 'corregir', label: 'Informes en tablas' });
    expect(fixed.summary).toContain(`Corregir un dato de la memoria: «${n.label}» → «Informes en tablas»`);
    expect(fixed.actions).toEqual([`knowledge.node.correct KnowledgeNode ${n.id}`]);
    expect(await owner.knowledgeNode.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ label: 'Informes en tablas', status: 'CONFIRMED', origin: 'USER' });
    const gone = await run('propose_knowledge_update', { nodeId: n.id, action: 'archivar' });
    expect(gone.summary).toContain('Archivar un dato de la memoria: «Informes en tablas»');
    expect(gone.summary).toContain('se puede recuperar');
    expect(await owner.knowledgeNode.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'OBSOLETE' });
    await brain();
    expect(await owner.knowledgeNode.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'OBSOLETE' });
    expect((await propose(bea, 'propose_knowledge_update', { nodeId: n.id, action: 'archivar' })).status).toBe(409);
    await as(ana).patch(`/knowledge/nodes/${n.id}`).send({ decision: 'CONFIRM' }).expect(200);
    expect(await owner.knowledgeNode.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'CONFIRMED' });
  });

  it('memoria: lo que sale de una tabla se cambia en su dato, y la ruta de curar sigue cerrada al asistente', async () => {
    const c = await competitor();
    await as(ana).patch(`/competitors/${c.id}`).send({ province: 'Granma' }).expect(200);
    await brain();
    const n = (await node(c.id))!;
    const res = await propose(bea, 'propose_knowledge_update', { nodeId: n.id, action: 'archivar' });
    expect([res.status, res.body.error?.code]).toEqual([409, 'KNOWLEDGE_DERIVED']);
    await (await agent(ana)).patch(`/knowledge/nodes/${n.id}`).send({ decision: 'OBSOLETE' }).expect(403);
  });

  it('memoria: nadie alcanza lo que otra persona aún no confirmó, y quien no edita la memoria no lee su texto en la tarjeta', async () => {
    const mine = await memory({ status: 'PENDING', label: `Secreto ${TAG}` });
    const foreign = await memory({ status: 'PENDING', userId: ana.id });
    expect((await propose(bea, 'propose_knowledge_update', { nodeId: foreign.id, action: 'archivar' })).status).toBe(404);
    // Ni siquiera el asistente de quien puede curar: en un chat no entra lo de otros.
    expect((await propose(ana, 'propose_knowledge_update', { nodeId: mine.id, action: 'archivar' })).status).toBe(404);

    const c = await card(bea, 'propose_knowledge_update', { nodeId: mine.id, action: 'archivar' });
    expect(c.summary).toContain(`Secreto ${TAG}`);
    const seen = (await as(apr).get(`/assistant/proposals/${c.id}`).expect(200)).body;
    expect(JSON.stringify(seen)).not.toContain('Secreto');
    expect(seen).toMatchObject({ canConfirm: false });
    expect(JSON.stringify((await as(apr).get('/assistant/proposals').expect(200)).body)).not.toContain('Secreto');
    await as(apr).post(`/assistant/proposals/${c.id}/confirm`).expect(403);
    expect((await as(bea).get(`/assistant/proposals/${c.id}`).expect(200)).body.summary).toContain('Secreto');
    expect(await confirm(ana, c.id)).toMatchObject({ status: 'CONFIRMED', error: null });
    const audit = await owner.auditEvent.findMany({ where: { tenantId: mia, OR: [{ entityId: mine.id }, { proposalId: c.id }] } });
    expect(JSON.stringify(audit)).not.toContain('Secreto');
  });

  // ---------- Lo común a todas ----------
  const cases = async (tenantId: string) => {
    const o = await offer(tenantId);
    await owner.offerProductMatch.create({ data: { tenantId, offerId: o.id, masterProductId: master, method: 'EXACTO', confidence: '0.9', status: 'PENDIENTE' } });
    const ch = await channel(tenantId);
    const [c, p, n] = [await competitor(tenantId), await product(tenantId), await memory({ tenantId, userId: null })];
    return [
      ['propose_archive_competitor', { competitorId: c.id, action: 'archivar' }, 'competitors'],
      ['propose_archive_product', { productId: p.id, action: 'archivar' }, 'products'],
      ['propose_archive_offer', { offerId: o.id, action: 'archivar' }, 'offers'],
      ['propose_archive_channel', { channelId: ch.id, action: 'archivar' }, 'collection'],
      ['propose_offer_update', { offerId: o.id, note: 'x' }, 'offers'],
      ['propose_channel_update', { channelId: ch.id, status: 'PAUSADO' }, 'collection'],
      ['propose_match_rejection', { offerId: o.id, modelId: master }, 'matching'],
      ['propose_knowledge_update', { nodeId: n.id, action: 'archivar' }, 'agent'],
    ] as [string, Record<string, string>, ScopeKey][];
  };

  it('id de otra empresa, 404; sin permiso, 403 y la tool no se ofrece; el asistente no confirma', async () => {
    const perms = async (p: Person) => new Set((await owner.membership.findFirstOrThrow({ where: { userId: p.id }, include: { role: { include: { permissions: { include: { permission: true } } } } } })).role.permissions.map((x) => x.permission.key));
    const [canEdit, canRead] = [await perms(bea), await perms(sol)];
    for (const [tool, params] of await cases(otra)) expect([tool, (await propose(bea, tool, params)).status]).toEqual([tool, 404]);
    for (const [tool, params, scope] of await cases(mia)) {
      expect([tool, (await propose(sol, tool, params)).status]).toEqual([tool, 403]);
      for (const key of [scope, 'all'] as const) {
        expect([tool, toolsFor(key, canEdit).some((t) => t.id === tool)]).toEqual([tool, true]);
        expect([tool, toolsFor(key, canRead).some((t) => t.id === tool)]).toEqual([tool, false]);
      }
      const c = await card(ana, tool, params);
      expect([tool, (await (await agent(ana)).post(`/assistant/proposals/${c.id}/confirm`)).status]).toEqual([tool, 403]);
      expect([tool, (await owner.actionProposal.findUniqueOrThrow({ where: { id: c.id } })).status]).toEqual([tool, 'PENDING']);
    }
  });

  it('si el dato cambió desde que se propuso, no guarda nada', async () => {
    const list = await cases(mia);
    const cards = new Map<string, string>();
    for (const [tool, params] of list) cards.set(tool, (await card(bea, tool, params)).id);
    const id = (tool: string, key: string) => list.find(([t]) => t === tool)![1][key];
    const [offerId, channelId] = [id('propose_archive_offer', 'offerId'), id('propose_archive_channel', 'channelId')];
    await as(ana).patch(`/competitors/${id('propose_archive_competitor', 'competitorId')}`).send({ name: `Otro nombre ${TAG}` }).expect(200);
    await as(ana).patch(`/products/${id('propose_archive_product', 'productId')}`).send({ name: 'Otro nombre' }).expect(200);
    await as(ana).patch(`/offers/${offerId}`).send({ price: '77', currency: 'USD', note: 'de otra persona' }).expect(200);
    await as(ana).patch(`/channels/${channelId}`).send({ status: 'PAUSADO' }).expect(200);
    await as(ana).post(`/offers/${offerId}/match`).send({ masterProductId: master }).expect(201);
    await as(ana).patch(`/knowledge/nodes/${id('propose_knowledge_update', 'nodeId')}`).send({ decision: 'CORRECT', label: 'Otro texto' }).expect(200);
    for (const [tool, proposal] of cards) expect([tool, (await confirm(ana, proposal)).status]).toEqual([tool, 'FAILED']);
    expect(await owner.offer.findUniqueOrThrow({ where: { id: offerId } })).toMatchObject({ archivedAt: null, note: 'de otra persona' });
    expect(await owner.sourceChannel.findUniqueOrThrow({ where: { id: channelId } })).toMatchObject({ archivedAt: null });
  });

  it('las rutas de archivar y recuperar son de una persona con permiso, y de su empresa', async () => {
    const [o, ch] = [await offer(), await channel()];
    for (const path of [`/offers/${o.id}`, `/channels/${ch.id}`]) {
      await as(dora).delete(path).expect(404);
      await as(dora).patch(path).send({ archived: false }).expect(404);
      await as(sol).delete(path).expect(403);
      await (await agent(ana)).delete(path).expect(403);
      expect((await as(ana).delete(path).expect(200)).body).toEqual({ ok: true });
      await as(ana).delete(path).expect(404);
      expect((await as(ana).get(path).expect(200)).body.archivedAt).toEqual(expect.any(String));
      expect((await as(ana).patch(path).send({ archived: false }).expect(200)).body.archivedAt).toBeNull();
    }
  });
});
