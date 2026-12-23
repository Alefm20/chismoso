// Lo que el asistente propone a quien no puede aprobar lo decide quien tiene ia.aprobar.
// La conversación sigue siendo privada. API real, conectada como chismoso_api.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { PROPOSAL_ACTIONS } from '../src/modules/assistant/proposals/proposal-actions.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient } from './auth/helpers.js';
import { cleanupTenants, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { planData, stepData } from './helpers/plan-data.js';

type Person = { id: string; name: string | null; cookie: string };
type Row = Record<string, unknown> & { id: string };

describe('Quién decide lo que propone el asistente (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let tenantId: string;
  let otra: string;
  const emails: string[] = [];
  // Vera y Omar venden; Ana y Bea son Dueñas; Dora, de otra empresa.
  let vera: Person;
  let omar: Person;
  let ana: Person;
  let bea: Person;
  let dora: Person;

  const person = async (roleId: string, tenant = tenantId): Promise<Person> => {
    const u = await createMember(owner, tenant, roleId);
    emails.push(u.email);
    return { id: u.id, name: u.name, cookie: await sessionCookie(u.id) };
  };
  const as = (p: Person) => webClient(app).set('Cookie', p.cookie);
  /** El asistente de `p` propone cancelar un plan suyo desde una conversación con mensajes. */
  const propose = async (p: Person, tenant = tenantId) => {
    const plan = await owner.agentPlan.create({ data: { ...planData({ title: 'Plan', status: 'APPROVED' }), tenantId: tenant, userId: p.id, steps: { create: [{ ...stepData(1), tenantId: tenant }] } } });
    const chat = await agentSession(owner, p, tenant);
    const res = await request(app.getHttpServer()).post('/assistant/proposals').set(chat.headers).send({ tool: 'cancel_plan', params: { planId: plan.id } }).expect(201);
    return { id: res.body.id as string, planId: plan.id, sessionId: chat.sessionId, body: res.body as Row };
  };
  const list = async (p: Person, query = '') => (await as(p).get(`/assistant/proposals${query}`).expect(200)).body as Row[];
  const confirm = (p: Person, id: string) => as(p).post(`/assistant/proposals/${id}/confirm`);
  const reject = (p: Person, id: string) => as(p).post(`/assistant/proposals/${id}/reject`);
  const planStatus = async (id: string) => (await owner.agentPlan.findUniqueOrThrow({ where: { id } })).status;
  const noticesOf = async (id: string, userId: string) =>
    (await owner.notification.findMany({ where: { entityId: id, userId }, orderBy: { createdAt: 'asc' } })).map((n) => `${n.kind} ${n.title} ${n.body ?? ''}`);

  beforeAll(async () => {
    app = await bootApi();
    owner = await createOwnerPrisma();
    tenantId = (await createTenant(owner, 'Aprobar')).id;
    otra = (await createTenant(owner, 'Ajena')).id;
    const [dueno, ventas] = [await templateRoleId(owner, 'dueno'), await templateRoleId(owner, 'ventas')];
    [vera, omar, ana, bea, dora] = [await person(ventas), await person(ventas), await person(dueno), await person(dueno), await person(dueno, otra)];
  });
  afterAll(async () => {
    await cleanupTenants([tenantId, otra].filter(Boolean), emails);
    await owner?.$disconnect();
    await app?.close();
  });

  it('quien puede aprobar ve la pendiente de otra persona: qué, riesgo, quién y cuándo; nunca la conversación', async () => {
    const { id, sessionId, body } = await propose(vera);
    expect(body).toMatchObject({ status: 'PENDING', waitsFor: 'approver' });
    const seen = (await list(ana, '?status=PENDING')).find((p) => p.id === id)!;
    expect(seen).toMatchObject({ tool: 'cancel_plan', risk: 'write', requestedBy: { id: vera.id, name: vera.name }, decidedBy: null, mine: false, canConfirm: true, canReject: true, sessionId: null });
    expect(seen.summary).toContain('Cancelar el plan');
    expect(seen.createdAt).toBeTruthy();
    expect(JSON.stringify(seen)).not.toContain(sessionId);
    expect(seen).not.toHaveProperty('params');
    await as(ana).get(`/assistant/proposals/${id}`).expect(200);
    await as(ana).get(`/assistant/sessions/${sessionId}`).expect(404);
    const own = (await list(vera)).find((p) => p.id === id)!;
    expect(own).toMatchObject({ mine: true, canConfirm: false, canReject: true, sessionId });
  });

  it('otra persona sin ia.aprobar y otra empresa reciben 404 y no la ven en la lista', async () => {
    const { id, planId } = await propose(vera);
    for (const p of [omar, dora]) {
      expect((await list(p)).map((x) => x.id)).not.toContain(id);
      await as(p).get(`/assistant/proposals/${id}`).expect(404);
      await reject(p, id).expect(404);
      expect(await noticesOf(id, p.id)).toEqual([]);
    }
    await confirm(omar, id).expect(403);
    await confirm(dora, id).expect(404);
    await confirm(vera, id).expect(403);
    expect(await planStatus(planId)).toBe('APPROVED');
  });

  it('al confirmar se ejecuta, quien la pidió ve el resultado y la auditoría dice quién pidió y quién aprobó', async () => {
    const { id, planId, sessionId } = await propose(vera);
    const res = await confirm(ana, id).expect(200);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', decidedBy: { id: ana.id, name: ana.name }, canConfirm: false, canReject: false, sessionId: null });
    expect(await planStatus(planId)).toBe('CANCELLED');
    expect((await list(vera)).find((p) => p.id === id)).toMatchObject({ status: 'CONFIRMED', decidedBy: { id: ana.id } });
    const [created, confirmed] = await owner.auditEvent.findMany({ where: { entityId: id }, orderBy: { occurredAt: 'asc' } });
    expect(created).toMatchObject({ actorType: 'AGENT', origin: 'ASISTENTE', userId: vera.id, sessionId });
    expect(confirmed).toMatchObject({ action: 'assistant.proposal.confirmed', actorType: 'PERSON', userId: ana.id, sessionId, proposalId: id });
    expect(confirmed.after).toMatchObject({ requestedBy: vera.id, decidedBy: ana.id, proposedBy: 'ASISTENTE' });
    // También lo que cambió al ejecutarla.
    const effect = await owner.auditEvent.findFirstOrThrow({ where: { entityId: planId, action: 'agent_plan.cancelled' } });
    expect(effect).toMatchObject({ actorType: 'PERSON', userId: ana.id, proposalId: id });
  });

  it('avisa a quien puede aprobar y, al decidirse, a quien la pidió; sin el texto de la propuesta', async () => {
    const { id } = await propose(vera);
    for (const p of [ana, bea]) {
      const [notice, ...more] = await noticesOf(id, p.id);
      expect(notice).toMatch(/^PROPOSAL_PENDING /);
      expect(notice).not.toContain('Cancelar el plan');
      expect(more).toEqual([]);
    }
    expect(await noticesOf(id, vera.id)).toEqual([]);
    await reject(bea, id).expect(200);
    const [result, ...rest] = await noticesOf(id, vera.id);
    expect(result).toMatch(/rechaz/);
    expect(result).not.toContain('Cancelar el plan');
    expect(rest).toEqual([]);
    // Quien puede confirmar la suya no molesta a las demás, y decidirla no le avisa a sí misma.
    const mine = await propose(ana);
    expect(mine.body.waitsFor).toBe('requester');
    expect(await noticesOf(mine.id, bea.id)).toEqual([]);
    await confirm(ana, mine.id).expect(200);
    expect(await noticesOf(mine.id, ana.id)).toHaveLength(1);
  });

  it('quien la pidió la puede rechazar; una decidida por otra persona ya no la ve quien no intervino', async () => {
    const { id, planId } = await propose(vera);
    await reject(vera, id).expect(200);
    expect(await planStatus(planId)).toBe('APPROVED');
    await as(ana).get(`/assistant/proposals/${id}`).expect(404);
    expect((await list(ana)).map((p) => p.id)).not.toContain(id);
    await confirm(ana, id).expect(409);
  });

  it('si quien la pidió ya no está activa no se confirma, pero se puede rechazar', async () => {
    const leaver = await person(await templateRoleId(owner, 'ventas'));
    const { id, planId } = await propose(leaver);
    await owner.membership.updateMany({ where: { userId: leaver.id }, data: { status: 'DESACTIVADO' } });
    const res = await confirm(ana, id).expect(409);
    expect(res.body.error.code).toBe('REQUESTER_INACTIVE');
    expect(await planStatus(planId)).toBe('APPROVED');
    await reject(ana, id).expect(200);
  });

  it('además de ia.aprobar hace falta el permiso de la acción; y proponerla exige el suyo', async () => {
    const actions = PROPOSAL_ACTIONS as Record<string, { permission: string; proposeWith?: string }>;
    const { cancel_plan: real } = actions;
    const { id } = await propose(vera);
    const keys = ['ia.usar', 'ia.aprobar', 'avisos.ver'];
    const role = await owner.role.create({ data: { tenantId, key: 'solo-ia', name: 'Solo IA', permissions: { create: keys.map((key) => ({ permission: { connect: { key } } })) } } });
    const lia = await person(role.id);
    try {
      actions.cancel_plan = { ...real, permission: 'catalogo.editar', proposeWith: 'ia.usar' };
      expect((await list(lia)).find((p) => p.id === id)).toMatchObject({ canConfirm: false, canReject: true });
      expect((await confirm(lia, id).expect(403)).body.error.code).toBe('FORBIDDEN');
      // Quien no podría confirmarla tampoco recibe el aviso.
      const next = await propose(vera);
      expect(await noticesOf(next.id, lia.id)).toEqual([]);
      expect(await noticesOf(next.id, ana.id)).toHaveLength(1);
      actions.cancel_plan = { ...real, permission: 'tasas.editar', proposeWith: undefined };
      const { headers } = await agentSession(owner, vera, tenantId);
      const res = await request(app.getHttpServer()).post('/assistant/proposals').set(headers).send({ tool: 'cancel_plan', params: { planId: next.planId } }).expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    } finally {
      actions.cancel_plan = real;
    }
    await confirm(ana, id).expect(200);
  });

  it('dos a la vez, confirmen o rechacen: solo vale la primera', async () => {
    for (let i = 0; i < 6; i++) {
      const { id, planId } = await propose(vera);
      const results = await Promise.all([confirm(ana, id), i % 2 ? reject(bea, id) : confirm(bea, id), reject(vera, id)]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409, 409]);
      const { status } = await owner.actionProposal.findUniqueOrThrow({ where: { id } });
      expect(await planStatus(planId)).toBe(status === 'CONFIRMED' ? 'CANCELLED' : 'APPROVED');
      expect(await owner.auditEvent.count({ where: { entityId: id, action: { in: ['assistant.proposal.confirmed', 'assistant.proposal.rejected'] } } })).toBe(1);
      expect(await noticesOf(id, vera.id)).toHaveLength(results[2].status === 200 ? 0 : 1);
    }
  });

  it('status=PENDING no trae las caducadas, ni a quien la pidió ni a quien aprueba', async () => {
    const [old, live] = [await propose(vera), await propose(vera)];
    await owner.actionProposal.update({ where: { id: old.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    for (const p of [vera, ana]) {
      const pending = (await list(p, '?status=PENDING')).map((x) => x.id);
      expect(pending).toContain(live.id);
      expect(pending).not.toContain(old.id);
    }
    expect((await list(vera)).find((p) => p.id === old.id)).toMatchObject({ canConfirm: false, canReject: false });
  });

  it('el Resumen de quien aprueba cuenta las pendientes de la empresa; el de los demás, las suyas', async () => {
    await owner.actionProposal.deleteMany({ where: { tenantId } });
    await propose(vera);
    const pending = async (p: Person) => ((await as(p).get('/summary').expect(200)).body.attention as { key: string; count: number }[]).find((a) => a.key === 'pending_proposals')?.count ?? 0;
    expect([await pending(ana), await pending(vera), await pending(omar), await pending(dora)]).toEqual([1, 1, 0, 0]);
  });
});
