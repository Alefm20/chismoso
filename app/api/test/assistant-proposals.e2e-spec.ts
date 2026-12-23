import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { planData, stepData } from './helpers/plan-data.js';
import { agentSession } from './helpers/agent-session.js';
import { ownerSession } from './helpers/owner-session.js';
import { purgeAudit } from './helpers/purge-audit.js';

// El agente propone; solo la persona (clave web) ejecuta. DEC-075, REQ-003.
// La única acción del catálogo es cancel_plan.
describe('Propuestas de acción del asistente (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let session: Awaited<ReturnType<typeof ownerSession>>;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  let agent: Awaited<ReturnType<typeof agentSession>>;
  const plugin = () => request.agent(app.getHttpServer()).set(agent.headers);
  const http = () => session.http(app);

  async function cleanup() {
    await purgeAudit(prisma, { entityType: { in: ['ActionProposal', 'AgentPlan'] } });
    await prisma.actionProposal.deleteMany();
    await prisma.agentPlan.deleteMany();
  }

  const newPlan = async (title: string) =>
    (await prisma.agentPlan.create({ data: { ...planData({ title, status: 'APPROVED' }), userId: session.user.id, steps: { create: [stepData(1), stepData(2)] } } })).id;
  const statusOf = async (id: string) => (await prisma.agentPlan.findUniqueOrThrow({ where: { id } })).status;
  const proposalStatus = async (id: string) => (await prisma.actionProposal.findUniqueOrThrow({ where: { id } })).status;

  const propose = (tool: string, params: Record<string, unknown>) =>
    plugin().post('/assistant/proposals').send({ tool, params });
  const confirm = (id: string) => http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', web());
  const reject = (id: string) => http().post(`/assistant/proposals/${id}/reject`).set('x-client-key', web());

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    session = await ownerSession();
    prisma = await createOwnerPrisma();
    await cleanup();
    agent = await agentSession(prisma, session.user, session.tenantId);
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
    await session.cleanup();
  });

  it('el agente crea una propuesta PENDING con un resumen calculado por la API; no expone hash ni parámetros', async () => {
    const planId = await newPlan('Neveras');
    const res = await propose('cancel_plan', { planId }).expect(201);
    expect(res.body).toMatchObject({ tool: 'cancel_plan', status: 'PENDING', risk: 'write' });
    expect(res.body.summary).toMatch(/^Cancelar el plan «Neveras»: 0 .* 2 pendientes/);
    expect(res.body).not.toHaveProperty('hash');
    expect(res.body).not.toHaveProperty('params');
    const audit = await prisma.auditEvent.findFirst({ where: { action: 'assistant.proposal.created', entityId: res.body.id } });
    expect(audit).toMatchObject({ actorType: 'AGENT', origin: 'ASISTENTE', userId: session.user.id, sessionId: agent.sessionId });
    // Proponer no cambia nada.
    expect(await statusOf(planId)).toBe('APPROVED');
  });

  it('solo el agente propone y solo la persona confirma o rechaza', async () => {
    const planId = await newPlan('Solo web');
    await http().post('/assistant/proposals').set('x-client-key', web()).send({ tool: 'cancel_plan', params: { planId } }).expect(403);
    const p = await propose('cancel_plan', { planId }).expect(201);
    await plugin().post(`/assistant/proposals/${p.body.id}/confirm`).expect(403);
    await plugin().post(`/assistant/proposals/${p.body.id}/reject`).expect(403);
    expect(await statusOf(planId)).toBe('APPROVED');
    expect(await proposalStatus(p.body.id)).toBe('PENDING');
  });

  it('valida la petición: acción desconocida o retirada, parámetros inválidos, campos extra y datos inexistentes', async () => {
    const planId = await newPlan('Validación');
    await propose('format_disk', {}).expect(400);
    await propose('delete_fact', { factId: planId }).expect(400);
    await propose('cancel_plan', {}).expect(400);
    await propose('cancel_plan', { planId: 'no-uuid' }).expect(400);
    await propose('cancel_plan', { planId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    await plugin().post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId }, extra: 1 }).expect(400);
    const done = (await prisma.agentPlan.create({ data: { ...planData({ status: 'DONE' }), userId: session.user.id } })).id;
    await propose('cancel_plan', { planId: done }).expect(400);
  });

  it('confirmar ejecuta como PERSONA, una sola vez', async () => {
    const planId = await newPlan('Confirmar');
    const p = await propose('cancel_plan', { planId }).expect(201);
    const done = await confirm(p.body.id).expect(200);
    expect(done.body.status).toBe('CONFIRMED');
    expect(await statusOf(planId)).toBe('CANCELLED');
    const planAudit = await prisma.auditEvent.findFirst({ where: { action: 'agent_plan.cancelled', entityId: planId } });
    expect(planAudit?.actorType).toBe('PERSON');
    const propAudit = await prisma.auditEvent.findFirst({ where: { action: 'assistant.proposal.confirmed', entityId: p.body.id } });
    expect(propAudit?.actorType).toBe('PERSON');
    await confirm(p.body.id).expect(409); // un solo uso
    await reject(p.body.id).expect(409);
  });

  it('rechazar la propuesta no toca el plan y ya no se puede confirmar', async () => {
    const planId = await newPlan('Rechazar');
    const p = await propose('cancel_plan', { planId }).expect(201);
    const res = await reject(p.body.id).expect(200);
    expect(res.body.status).toBe('REJECTED');
    await confirm(p.body.id).expect(409);
    expect(await statusOf(planId)).toBe('APPROVED');
  });

  it('si los parámetros guardados se alteran, no se ejecuta y queda FAILED', async () => {
    const mine = await newPlan('Original');
    const other = await newPlan('Ajeno');
    const p = await propose('cancel_plan', { planId: mine }).expect(201);
    await prisma.actionProposal.update({ where: { id: p.body.id }, data: { params: { planId: other } } });
    await confirm(p.body.id).expect(409);
    expect(await proposalStatus(p.body.id)).toBe('FAILED');
    expect([await statusOf(mine), await statusOf(other)]).toEqual(['APPROVED', 'APPROVED']);
  });

  it('una propuesta caducada no se ejecuta', async () => {
    const planId = await newPlan('Caducada');
    const p = await propose('cancel_plan', { planId }).expect(201);
    await prisma.actionProposal.update({ where: { id: p.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await confirm(p.body.id).expect(409);
    expect(await proposalStatus(p.body.id)).toBe('EXPIRED');
    expect(await statusOf(planId)).toBe('APPROVED');
  });

  it('si el plan desaparece entre la propuesta y la confirmación, queda FAILED con el motivo', async () => {
    const planId = await newPlan('Se va');
    const p = await propose('cancel_plan', { planId }).expect(201);
    await prisma.agentPlan.delete({ where: { id: planId } });
    const res = await confirm(p.body.id).expect(200);
    expect(res.body.status).toBe('FAILED');
    expect(res.body.error).toBeTruthy();
    expect(await prisma.auditEvent.count({ where: { action: 'assistant.proposal.failed', entityId: p.body.id } })).toBe(1);
  });

  it('dos confirmaciones a la vez: solo una ejecuta', async () => {
    const planId = await newPlan('Carrera');
    const p = await propose('cancel_plan', { planId }).expect(201);
    const results = await Promise.all([confirm(p.body.id), confirm(p.body.id)]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await prisma.auditEvent.count({ where: { action: 'agent_plan.cancelled', entityId: planId } })).toBe(1);
  });

  it('al reabrir la conversación, la tarjeta guardada se repinta con el estado real', async () => {
    const planId = await newPlan('Tarjeta');
    const p = await propose('cancel_plan', { planId }).expect(201);
    const created = await http().post('/assistant/sessions').set('x-client-key', web()).send({ scope: 'agent' }).expect(201);
    await prisma.assistantMessage.create({
      data: {
        sessionId: created.body.id,
        role: 'ASSISTANT',
        content: 'Te propongo cancelarlo.',
        data: { blocks: [{ kind: 'proposal', data: { id: p.body.id, tool: 'cancel_plan', summary: p.body.summary, risk: 'write', status: 'PENDING', error: null } }] },
      },
    });
    const before = await http().get(`/assistant/sessions/${created.body.id}`).set('x-client-key', web()).expect(200);
    expect(before.body.messages[0].data.blocks[0].data.status).toBe('PENDING');
    await confirm(p.body.id).expect(200);
    const after = await http().get(`/assistant/sessions/${created.body.id}`).set('x-client-key', web()).expect(200);
    expect(after.body.messages[0].data.blocks[0].data.status).toBe('CONFIRMED');
    // La conversación sin bloques no cambia.
    const plain = await http().post('/assistant/sessions').set('x-client-key', web()).send({}).expect(201);
    await http().get(`/assistant/sessions/${plain.body.id}`).set('x-client-key', web()).expect(200);
    await prisma.assistantSession.deleteMany({ where: { id: { in: [created.body.id, plain.body.id] } } });
  });

  it('lista y consulta propuestas con filtro por estado', async () => {
    const pending = await http().get('/assistant/proposals?status=PENDING').set('x-client-key', web()).expect(200);
    expect(pending.body.length).toBeGreaterThan(0);
    for (const item of pending.body) expect(item.status).toBe('PENDING');
    const one = await http().get(`/assistant/proposals/${pending.body[0].id}`).set('x-client-key', web()).expect(200);
    expect(one.body.id).toBe(pending.body[0].id);
    await http().get('/assistant/proposals?status=NOPE').set('x-client-key', web()).expect(400);
    await http().get('/assistant/proposals/00000000-0000-4000-8000-000000000000').set('x-client-key', web()).expect(404);
  });
});
