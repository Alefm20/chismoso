// El cerebro del mercado contra Postgres real, con la API como chismoso_api. Todos los
// datos son inventados.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { ContextBuilder } from '../src/modules/knowledge/context-builder.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';

const TAG = `s12${randomUUID().slice(0, 6)}`;
const PHONE = '52345678';
const dayAgo = (n: number) => new Date(new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10));

describe('Cerebro del mercado (e2e)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let projector: KnowledgeProjector;
  let ledger: KnowledgeLedger;
  const tenants: string[] = [];
  const emails: string[] = [];
  let A: string;
  let B: string;
  let dueno: { id: string; cookie: string };
  let ventas: { id: string; cookie: string };
  let corto: { id: string; cookie: string }; // ve el cerebro, pero no el mercado
  let ajeno: { id: string; cookie: string };
  let competitorId: string;
  let productId: string;
  let offerId: string;
  let channelId: string;
  let foreignCompetitor: string;

  const get = (path: string, who = dueno, tenant = A) => webClient(app).get(path).set('Cookie', who.cookie).set('X-Tenant-Id', tenant);
  const nodes = (tenantId = A) => owner.knowledgeNode.findMany({ where: { tenantId }, orderBy: [{ type: 'asc' }, { key: 'asc' }] });
  const edges = (tenantId = A) => owner.knowledgeEdge.findMany({ where: { tenantId }, orderBy: { id: 'asc' } });
  const price = (amount: string, daysAgo: number, currency = 'USD', amountUsd: string | null = amount) =>
    owner.offerPriceHistory.create({ data: { tenantId: A, offerId, amount, currency, amountUsd, date: dayAgo(daysAgo) } });

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    projector = app.get(KnowledgeProjector);
    ledger = app.get(KnowledgeLedger);
    A = (await createTenant(owner, 'CerA')).id;
    B = (await createTenant(owner, 'CerB')).id;
    tenants.push(A, B);
    const member = async (tenantId: string, roleId: string) => {
      const m = await createMember(owner, tenantId, roleId);
      emails.push(m.email);
      return { id: m.id, cookie: await sessionCookie(m.id) };
    };
    dueno = await member(A, await templateRoleId(owner, 'dueno'));
    ventas = await member(A, await templateRoleId(owner, 'ventas'));
    const role = await owner.role.create({ data: { tenantId: A, key: 'corto', name: 'Corto', permissions: { create: ['cerebro.ver', 'ia.aprobar', 'ia.usar'].map((key) => ({ permission: { connect: { key } } })) } } });
    corto = await member(A, role.id);
    ajeno = await member(B, await templateRoleId(owner, 'dueno'));

    const category = await owner.category.findUniqueOrThrow({ where: { path: 'energia/paneles' } });
    const master = await owner.masterProduct.create({ data: { brand: `${TAG}sol`, model: 'SX-550', categoryId: category.id } });
    productId = (await owner.tenantProduct.create({ data: { tenantId: A, sku: `${TAG}-1`, name: `${TAG} Panel propio`, masterProductId: master.id } })).id;
    competitorId = (await owner.competitor.create({ data: { tenantId: A, name: `${TAG} Tienda Uno`, payment: `Llamar a Juana ${PHONE}`, brands: [`${TAG}sol`] } })).id;
    await owner.competitorContact.create({ data: { tenantId: A, competitorId, nameEnc: Buffer.from('Juana Inventada'), phoneHash: PHONE } });
    channelId = (await owner.sourceChannel.create({ data: { tenantId: A, competitorId, name: 'Web', baseUrl: `https://${TAG}.example`, type: 'COMPETIDOR', status: 'ACTIVO' } })).id;
    offerId = (await owner.offer.create({ data: { tenantId: A, channelId, competitorId, categoryId: category.id, externalId: 'e1', title: `Panel WhatsApp ${PHONE}`, sellerName: 'Juana Inventada' } })).id;
    await owner.offerProductMatch.create({ data: { tenantId: A, offerId, masterProductId: master.id, method: 'MANUAL', confidence: '1', status: 'CONFIRMADO' } });
    // 100 → 104,99 (no llega) → 110,2395 (justo el 5 %) → en CUP, igual en USD → en CUP, sin tasa.
    await price('100', 9);
    await price('104.99', 8);
    await price('110.2395', 7);
    await price('44095.8', 6, 'CUP', '110.2395');
    await price('99', 5, 'USD', null);

    foreignCompetitor = (await owner.competitor.create({ data: { tenantId: B, name: `${TAG} Ajena` } })).id;
    await owner.assistantSession.create({
      data: { tenantId: A, userId: ventas.id, title: 'Secreto de Ventas', context: { screen: { competitorId }, seen: [{ type: 'competitor', id: competitorId }] }, messages: { create: { tenantId: A, role: 'USER', content: 'hola' } } },
    });
    await owner.actionProposal.create({
      data: { tenantId: A, userId: ventas.id, decidedBy: dueno.id, tool: 'propose_product', params: {}, summary: `Crear X para Juana ${PHONE}`, risk: 'write', hash: 'h', status: 'CONFIRMED', expiresAt: new Date(), decidedAt: new Date() },
    });
    await projector.projectAll(A);
    await projector.projectAll(B);
  });

  afterAll(async () => {
    if (owner) {
      await cleanupTenants(tenants, emails);
      await owner.masterProduct.deleteMany({ where: { brand: { startsWith: TAG } } });
      await owner.$disconnect();
    }
    await app?.close();
  });

  it('proyecta cada tipo y solo los cambios de precio del 5 % o más', async () => {
    const all = await nodes();
    const count = (type: string) => all.filter((n) => n.type === type).length;
    for (const type of ['COMPANY_SELF', 'COMPETITOR', 'BRAND', 'MARKET', 'CHANNEL', 'CONVERSATION', 'DECISION']) expect(count(type), type).toBe(1);
    expect(count('PRODUCT')).toBe(2);
    expect(all.filter((n) => n.type === 'PRICE_EVENT').map((n) => (n.value as { cambioPct: string }).cambioPct)).toEqual(['5.0']);
    const links = await owner.knowledgeEdge.findMany({ where: { tenantId: A }, include: { from: true, to: true } });
    const seen = new Set(links.map((e) => `${e.from.type} ${e.relation} ${e.to.type}`));
    for (const l of ['COMPETITOR OFFERS PRODUCT', 'PRODUCT EQUIVALENT_TO PRODUCT', 'COMPANY_SELF COMPETES_WITH COMPETITOR', 'PRICE_EVENT CHANGED_PRICE PRODUCT', 'CONVERSATION MENTIONS COMPETITOR']) expect(seen).toContain(l);
  });

  it('ni contactos, ni teléfonos, ni nombres de particulares, ni textos del chat', async () => {
    const text = JSON.stringify([await nodes(), await edges()]);
    for (const secret of [PHONE, 'Juana', 'Secreto de Ventas']) expect(text).not.toContain(secret);
  });

  it('reconstruirlo no duplica ni toca nada; si falta una parte, la repone', async () => {
    const before = [await nodes(), await edges()];
    await projector.projectAll(A);
    // La raíz «Person» la reescribe siempre su propia proyección.
    const still = ([n, e]: unknown[][]) => [(n as { type: string }[]).filter((x) => x.type !== 'Person'), e];
    expect(still([await nodes(), await edges()])).toEqual(still(before));

    await owner.knowledgeNode.deleteMany({ where: { tenantId: A, type: { in: ['COMPETITOR', 'PRICE_EVENT'] } } });
    await projector.projectAll(A);
    expect((await nodes()).length).toBe(before[0].length);
    expect((await edges()).length).toBe(before[1].length);
  });

  it('cada empresa ve solo lo suyo y cada persona, lo que le permiten sus permisos', async () => {
    const labels = async (who: typeof dueno, tenant = A) => JSON.stringify((await get('/knowledge/export', who, tenant).expect(200)).body);
    expect(await labels(dueno)).toContain(`${TAG} Tienda Uno`);
    expect(await labels(ajeno, B)).not.toContain(`${TAG} Tienda Uno`);
    const node = (await nodes()).find((n) => n.type === 'COMPETITOR')!;
    await get(`/knowledge/nodes/${node.id}`, ajeno, B).expect(404);
    await get(`/knowledge/nodes/${node.id}`, corto).expect(404);
    const less = (await get('/knowledge/export', corto).expect(200)).body;
    expect([...new Set(less.nodes.map((n: { type: string }) => n.type))].sort((a, b) => String(a).localeCompare(String(b)))).toEqual(['COMPANY_SELF', 'DECISION', 'Person']);
    // La conversación, ni el Dueño.
    const talk = (await nodes()).find((n) => n.type === 'CONVERSATION')!;
    await get(`/knowledge/nodes/${talk.id}`, dueno).expect(404);
    await get(`/knowledge/nodes/${talk.id}`, ventas).expect(200);
  });

  it('el contexto lleva la competencia y el producto que se ven; ajenos o sin permiso, 404', async () => {
    const text = (await get(`/knowledge/context?competitorId=${competitorId}&productId=${productId}`).expect(200)).body.text as string;
    expect(text).toContain('Lo que la persona está viendo');
    expect(text).toContain(`Competencia: ${TAG} Tienda Uno (competitorId ${competitorId})`);
    expect(text).toContain(`Producto nuestro: ${TAG} Panel propio`);
    expect(text).toMatch(new RegExp(`Lo ofrece \\(1\\): ${TAG} Tienda Uno`));
    expect(text).toMatch(/Últimos cambios de precio \(1\): .*subió un 5 %/);
    await get(`/knowledge/context?competitorId=${foreignCompetitor}`).expect(404);
    await get(`/knowledge/context?competitorId=${competitorId}`, corto).expect(404);
    const viewer = { tenantId: A, userId: corto.id, permissions: new Set(['competidores.ver']) };
    expect(await app.get(ContextBuilder).forScreen(viewer, { competitorId })).toBe(`### Lo que la persona está viendo\n- Competencia: ${TAG} Tienda Uno (competitorId ${competitorId})`);
  });

  it('las cifras del estudio dan una tendencia, una sola vez, y un informe del asistente queda sin confirmar', async () => {
    const master = await owner.masterProduct.findFirstOrThrow({ where: { brand: `${TAG}sol` }, include: { category: true } });
    const stat = (n: number, medianUsd: string) => ({ tenantId: A, day: dayAgo(n), marketId: master.category.marketId, categoryId: master.categoryId, masterProductId: master.id, offers: 3, sellers: 3, medianUsd });
    await owner.marketDailyStat.createMany({ data: [stat(20, '100'), stat(1, '90')] });
    const report = await owner.marketReport.create({ data: { tenantId: A, title: 'Informe inventado', body: 'x', periodFrom: dayAgo(20), periodTo: dayAgo(1), createdBy: 'AGENTE', userId: ventas.id } });
    expect([await ledger.ingestStudy(A), await ledger.ingestStudy(A)]).toEqual([1, 0]);
    expect((await ledger.processPending(A)).failed).toBe(0);
    const all = await nodes();
    expect(all.filter((n) => n.type === 'TREND')).toMatchObject([{ status: 'INFERRED', label: `${TAG}sol SX-550: el precio ofertado bajó un 10 % en 19 días` }]);
    expect(all.find((n) => n.refEntityId === report.id)).toMatchObject({ type: 'REPORT', status: 'INFERRED', origin: 'AGENT' });
  });

  it('un cambio llega por la auditoría; lo archivado queda obsoleto y vuelve si se recupera, también si se corrigió', async () => {
    const node = (await nodes()).find((n) => n.type === 'COMPETITOR')!;
    await webClient(app).patch(`/knowledge/nodes/${node.id}`).set('Cookie', dueno.cookie).set('X-Tenant-Id', A).send({ decision: 'CORRECT', label: 'Corregida' }).expect(200);
    await owner.knowledgeNode.update({ where: { id: node.id }, data: { curatedAt: new Date(Date.now() - 60_000) } });
    const audit = async (archivedAt: Date | null) => {
      await owner.competitor.update({ where: { id: competitorId }, data: { archivedAt } });
      await owner.auditEvent.create({ data: { tenantId: A, actorType: 'PERSON', action: 'competidores.editar', entityType: 'competitor', entityId: competitorId } });
      expect(await ledger.ingestAudit(A)).toBeGreaterThan(0);
      expect((await ledger.processPending(A)).failed).toBe(0);
      return owner.knowledgeNode.findUniqueOrThrow({ where: { id: node.id } });
    };
    expect(await audit(new Date())).toMatchObject({ status: 'OBSOLETE' });
    expect(await audit(null)).toMatchObject({ status: 'CONFIRMED', label: 'Corregida' });
    const live = await owner.knowledgeEdge.count({ where: { tenantId: A, fromId: node.id, relation: 'OFFERS', status: 'CONFIRMED' } });
    expect(live).toBe(2);
  });
});
