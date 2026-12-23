// DEC-132 y R1: en el cerebro, los planes y sus resultados los ven su autor y quien tiene
// ia.aprobar; lo que propuso el asistente de otra persona, solo si está confirmado (o quien
// tiene cerebro.editar, en la pantalla). Lo oculto no se deduce: ni 403, ni recuentos, ni
// relaciones. API real, conectada como chismoso_api.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { planData, stepData } from './helpers/plan-data.js';

type Person = { id: string; cookie: string };
type Get = (path: string) => Promise<{ status: number; body: any }>;

const PLAN = 'Plan zafiro de Vera';
const OUTCOME = 'Resumen zafiro reservado';
const MEMORY = { rechazada: 'Zafiro rechazado', obsoleta: 'Zafiro obsoleto', pendiente: 'Zafiro pendiente', confirmada: 'Zafiro confirmado', corregida: 'Zafiro sin corregir' };
const REASON = 'motivo zafiro privado';

describe('Qué ve cada persona en el cerebro (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let tenantId: string;
  const emails: string[] = [];
  // Vera y Omar venden; Ana es Dueña; Eva cura el cerebro pero no aprueba.
  let vera: Person;
  let omar: Person;
  let ana: Person;
  let eva: Person;
  let shared: string;
  let hidden: string[]; // el plan y su resultado
  const ids: Record<string, string> = {};

  const web = (p: Person): Get => (path) => webClient(app).get(path).set('Cookie', p.cookie);
  const agent = async (p: Person): Promise<Get> => {
    const { headers } = await agentSession(owner, p, tenantId);
    return (path) => request(app.getHttpServer()).get(path).set(headers);
  };
  const curate = (id: string, body: object) => webClient(app).patch(`/knowledge/nodes/${id}`).set('Cookie', ana.cookie).send(body).expect(200);
  /** Todo lo que se puede leer, de una vez. */
  const everything = async (get: Get) => {
    const root = (await owner.knowledgeNode.findFirstOrThrow({ where: { tenantId, type: 'Person' } })).id;
    const paths = [
      '/knowledge/overview', '/knowledge/export', '/knowledge/nodes?limit=200', '/knowledge/nodes?q=zafiro', '/knowledge/context', '/knowledge/context?focus=zafiro',
      '/knowledge/context?focus=compartido', `/knowledge/nodes/${root}`, `/knowledge/nodes/${shared}`, `/knowledge/nodes/${root}/neighbors?depth=2&includeRejected=true`,
      `/knowledge/nodes/${shared}/neighbors?depth=2&includeRejected=true`, '/audit?pageSize=200',
      ...[...hidden, ...Object.values(ids)].flatMap((id) => [`/knowledge/nodes/${id}`, `/knowledge/nodes/${id}/neighbors?includeRejected=true`]),
    ];
    const out: string[] = [];
    for (const path of paths) out.push(JSON.stringify((await get(path)).body));
    return out.join('\n');
  };

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Cerebro')).id;
    const person = async (roleId: string): Promise<Person> => {
      const u = await createMember(owner, tenantId, roleId);
      emails.push(u.email);
      return { id: u.id, cookie: await sessionCookie(u.id) };
    };
    const [dueno, ventas] = [await templateRoleId(owner, 'dueno'), await templateRoleId(owner, 'ventas')];
    const curator = await owner.role.create({ data: { tenantId, key: 'cura', name: 'Cura', permissions: { create: ['cerebro.ver', 'cerebro.editar', 'ia.usar', 'auditoria.ver'].map((key) => ({ permission: { connect: { key } } })) } } });
    [vera, omar, ana, eva] = [await person(ventas), await person(ventas), await person(dueno), await person(curator.id)];

    // Lo que propone el asistente de Vera, y qué decide Ana de cada cosa.
    const { headers } = await agentSession(owner, vera, tenantId);
    const items = Object.values(MEMORY).map((label) => ({ type: 'Preference', label, reason: REASON }));
    const res = await request(app.getHttpServer()).post('/knowledge/proposals').set(headers).send({ items }).expect(201);
    Object.keys(MEMORY).forEach((name, i) => (ids[name] = res.body.items[i].id));
    await curate(ids.rechazada, { decision: 'REJECT' });
    await curate(ids.obsoleta, { decision: 'OBSOLETE' });
    await curate(ids.confirmada, { decision: 'CONFIRM' });
    await curate(ids.corregida, { decision: 'CORRECT', label: 'Ya corregido', value: {} });

    // Un plan de Vera que terminó y produjo un nodo que ve todo el mundo.
    shared = (await owner.knowledgeNode.create({ data: { tenantId, type: 'Learning', key: 'learning:c', label: 'Dato compartido', layer: 'STRATEGIC', status: 'CONFIRMED', origin: 'USER' } })).id;
    const plan = await owner.agentPlan.create({
      data: {
        ...planData({ title: PLAN, status: 'DONE', summary: OUTCOME }), tenantId, userId: vera.id, approvedBy: ana.id,
        steps: { create: [{ ...stepData(1, { status: 'DONE', report: { refs: { KnowledgeNode: [shared] } } }), tenantId }] },
      },
    });
    await app.get(KnowledgeProjector).projectPlan(tenantId, plan.id);
    const nodes = await owner.knowledgeNode.findMany({ where: { tenantId, refEntityId: plan.id }, orderBy: { type: 'asc' } });
    expect(nodes.map((n) => n.type)).toEqual(['Plan', 'PlanOutcome']);
    hidden = nodes.map((n) => n.id);
    // Las dos direcciones: el compartido también apunta al plan.
    await owner.knowledgeEdge.create({ data: { tenantId, fromId: shared, toId: hidden[0], relation: 'RELATES_TO', status: 'CONFIRMED', origin: 'USER' } });
    await owner.knowledgeEvent.create({ data: { tenantId, userId: ana.id, type: 'PLAN_CHANGED', payload: { entityType: 'AgentPlan', entityId: plan.id }, idempotencyKey: `prueba:${plan.id}` } });
  });
  afterAll(async () => {
    await cleanupTenants([tenantId].filter(Boolean), emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it.each(['web', 'asistente'])('R1 · Omar no encuentra la memoria sin confirmar, rechazada u obsoleta de Vera (%s)', async (via) => {
    const seen = await everything(via === 'web' ? web(omar) : await agent(omar));
    expect(seen).toContain(MEMORY.confirmada);
    expect(seen).toContain('Ya corregido');
    for (const name of ['rechazada', 'obsoleta', 'pendiente', 'corregida'] as const) expect(seen, name).not.toContain(MEMORY[name]);
    const get = web(omar);
    for (const id of [ids.rechazada, ids.obsoleta, ids.pendiente]) {
      expect([(await get(`/knowledge/nodes/${id}`)).status, (await get(`/knowledge/nodes/${id}/neighbors?includeRejected=true`)).status]).toEqual([404, 404]);
    }
  });

  it('R1 · Vera ve lo suyo; quien tiene cerebro.editar lo ve en la pantalla, pero no entra en su chat', async () => {
    const mine = await everything(web(vera));
    for (const name of ['rechazada', 'obsoleta', 'pendiente'] as const) expect(mine, name).toContain(MEMORY[name]);
    for (const p of [ana, eva]) {
      const list = (await web(p)('/knowledge/nodes?q=zafiro&type=Preference')).body;
      expect(list.items.map((n: { label: string }) => n.label)).toEqual(expect.arrayContaining([MEMORY.rechazada, MEMORY.obsoleta, MEMORY.pendiente]));
      expect(await everything(await agent(p))).not.toMatch(/Zafiro (rechazado|obsoleto|pendiente)/);
      expect((await web(p)('/knowledge/context?focus=zafiro')).body.text).not.toMatch(/Zafiro (rechazado|obsoleto|pendiente)/);
    }
  });

  it('R1 · la auditoría de curar no guarda el texto de lo que no ve todo el mundo', async () => {
    const events = await owner.auditEvent.findMany({ where: { tenantId, entityType: 'KnowledgeNode' } });
    const of = (id: string) => JSON.stringify(events.filter((e) => e.entityId === id).map((e) => [e.before, e.after]));
    for (const name of ['rechazada', 'obsoleta', 'corregida'] as const) {
      expect(of(ids[name]), name).not.toContain(MEMORY[name]);
      expect(of(ids[name]), name).not.toContain(REASON);
    }
    expect(of(ids.rechazada)).toContain('REJECTED');
    expect(of(ids.corregida)).toContain('Ya corregido');
    // Rechazar algo que ya veía todo el mundo tampoco deja su texto detrás.
    const extra = await owner.knowledgeNode.create({ data: { tenantId, userId: vera.id, type: 'Goal', key: 'goal:t', label: 'Zafiro temporal', layer: 'SEMANTIC', status: 'CONFIRMED', origin: 'AGENT' } });
    await curate(extra.id, { decision: 'REJECT' });
    const last = await owner.auditEvent.findMany({ where: { entityId: extra.id } });
    expect(JSON.stringify(last)).not.toContain('Zafiro temporal');
  });

  it('R1 · proponer lo mismo no delata que ya estaba rechazado', async () => {
    const { headers } = await agentSession(owner, omar, tenantId);
    const label = MEMORY.rechazada.toUpperCase();
    const res = await request(app.getHttpServer()).post('/knowledge/proposals').set(headers).send({ items: [{ type: 'Preference', label }] }).expect(201);
    expect(res.body.items[0]).toMatchObject({ label, status: 'PENDING', known: false });
    expect((await owner.knowledgeNode.findUniqueOrThrow({ where: { id: ids.rechazada } })).status).toBe('REJECTED');
  });

  it.each(['web', 'asistente'])('DEC-132 · Omar no encuentra el plan de Vera ni su resultado (%s)', async (via) => {
    const seen = await everything(via === 'web' ? web(omar) : await agent(omar));
    expect(seen).toContain('Dato compartido');
    expect(seen).not.toContain(PLAN);
    expect(seen).not.toContain(OUTCOME);
    expect(seen).not.toMatch(/PRODUCED/);
    for (const id of hidden) {
      for (const path of [`/knowledge/nodes/${id}`, `/knowledge/nodes/${id}/neighbors`]) {
        const [no, none] = [await web(omar)(path), await web(omar)(path.replace(id, '00000000-0000-4000-8000-000000000000'))];
        expect([no.status, no.body]).toEqual([404, none.body]);
      }
    }
  });

  it('DEC-132 · tampoco lo delatan los recuentos ni las relaciones', async () => {
    const get = web(omar);
    const overview = (await get('/knowledge/overview')).body;
    const list = (await get('/knowledge/nodes?limit=200')).body;
    const exported = (await get('/knowledge/export')).body;
    expect(overview.totals.nodes).toBe(list.total);
    expect(list.total).toBe(list.items.length);
    expect(exported.nodes).toHaveLength(list.total);
    expect(overview.byType.map((t: { type: string }) => t.type)).not.toEqual(expect.arrayContaining(['Plan']));
    expect(overview.byLayer.EPISODIC).toBeUndefined();
    expect(overview.timeline.reduce((n: number, d: Record<string, number>) => n + d.EPISODIC, 0)).toBe(0);
    // De la cola de trabajo, solo lo que hizo ella.
    expect(overview.ledger.pending).toBe(await owner.knowledgeEvent.count({ where: { tenantId, userId: omar.id, processedAt: null } }));
    const known = new Set(exported.nodes.map((n: { id: string }) => n.id));
    for (const e of exported.edges) expect(known.has(e.fromId) && known.has(e.toId)).toBe(true);
    expect(list.items.find((n: { id: string }) => n.id === shared)._count).toEqual({ outgoing: 0, incoming: 0 });
    const detail = (await get(`/knowledge/nodes/${shared}`)).body;
    expect([detail.outgoing, detail.incoming]).toEqual([[], []]);
    for (const type of ['Plan', 'PlanOutcome']) expect((await get(`/knowledge/nodes?type=${type}`)).body).toEqual({ total: 0, items: [] });
  });

  it('DEC-132 · su autora y quien tiene ia.aprobar sí lo ven', async () => {
    for (const p of [vera, ana]) {
      const seen = await everything(web(p));
      expect(seen).toContain(PLAN);
      expect(seen).toContain(OUTCOME);
      expect((await web(p)('/knowledge/context?focus=zafiro')).body.text).toContain(PLAN);
    }
    expect((await web(ana)('/knowledge/overview')).body.ledger.pending).toBeGreaterThan(0);
    expect(await everything(await agent(vera))).toContain(PLAN);
  });

  it('DEC-132 · curar el cerebro no da acceso a los planes: ni verlos ni decidir sobre ellos', async () => {
    const seen = await everything(web(eva));
    expect(seen).not.toContain(PLAN);
    expect(seen).not.toContain(OUTCOME);
    await webClient(app).patch(`/knowledge/nodes/${hidden[0]}`).set('Cookie', eva.cookie).send({ decision: 'CONFIRM' }).expect(404);
    // Con lo demás ya proyectado, lo único nuevo es el plan.
    await app.get(KnowledgeProjector).projectAll(tenantId);
    const before = (await web(eva)('/knowledge/overview')).body.totals;
    await owner.agentPlan.create({ data: { ...planData({ title: 'Otro zafiro', status: 'APPROVED' }), tenantId, userId: vera.id } });
    const res = await webClient(app).post('/knowledge/project').set('Cookie', eva.cookie).expect(201);
    expect(res.body).toEqual({ nodes: 0, edges: 0, obsoleted: 0 });
    expect((await web(eva)('/knowledge/overview')).body.totals).toEqual(before);
    const event = await owner.auditEvent.findFirstOrThrow({ where: { tenantId, action: 'knowledge.projected' } });
    expect(event.after).toBeNull();
    // Y corregir uno, quien puede, no deja su título en la auditoría.
    await curate(hidden[0], { decision: 'CORRECT', label: 'Título zafiro nuevo' });
    expect(JSON.stringify(await owner.auditEvent.findMany({ where: { entityId: hidden[0] } }))).not.toMatch(/zafiro/i);
  });
});
