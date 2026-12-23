// REQ-097: conversaciones, adjuntos y propuestas son de cada persona, y ninguna
// empresa ve nada de otra. Con la API real conectada como chismoso_api: como
// superusuario RLS no se aplica y esta prueba no diría nada.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditService } from '../src/core/audit/audit.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { TenantDb } from '../src/core/prisma/tenant-db.js';
import { SystemSettingsService } from '../src/core/system-settings/system-settings.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { AgentRunsService } from '../src/modules/agent-runs/agent-runs.service.js';
import { PlanOrchestrator } from '../src/modules/agent-runs/orchestrator/plan-orchestrator.service.js';
import { AgentPlansService } from '../src/modules/agent-runs/plans/agent-plans.service.js';
import { PlanEventsService } from '../src/modules/agent-runs/plans/plan-events.service.js';
import { fixtureTemplatesDir, validInput } from '../src/modules/agent-runs/plans/plan-fixtures.js';
import { PlanProcesses } from '../src/modules/agent-runs/plans/plan-processes.js';
import { proposalHash, ProposalsService } from '../src/modules/assistant/proposals/proposals.service.js';
import { GoalsService } from '../src/modules/goals/goals.service.js';
import { AccessService } from '../src/core/auth/access.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { CLAUDE_SPAWNER, type ClaudeChild } from '../src/modules/assistant/runtime/claude-spawner.js';
import { bootApi, createMember, createTenant, sessionCookie, templateRoleId, webClient, webKey } from './auth/helpers.js';
import { cleanupTenants, cleanupUsers, createOwnerPrisma } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { planData, stepData } from './helpers/plan-data.js';
import { openSse, until } from './helpers/sse.js';

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill() {
    this.finish();
    return true;
  }
  finish() {
    if (this.stdout.writableEnded) return;
    this.stdout.write(`${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'ais-1' })}\n`);
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', 0));
  }
}

type Person = { id: string; email: string; cookie: string };

describe('Aislamiento entre personas y entre empresas (integración)', () => {
  let app: INestApplication<App>;
  let owner: PrismaClient;
  let dir: string;
  let principal: string;
  let otra: string;
  // Dos dueñas y dos vendedores de la misma empresa; Dora es dueña de otra.
  let ana: Person;
  let bea: Person;
  let vera: Person;
  let omar: Person;
  let dora: Person;
  const children: FakeChild[] = [];
  let hold = false; // el proceso de Claude no termina solo

  const as = (p: Person, key = webKey()) => webClient(app).set('Cookie', p.cookie).set('x-client-key', key);
  // Su asistente, trabajando en una conversación suya.
  const agentOf = async (p: Person) => request.agent(app.getHttpServer()).set((await agentSession(owner, p, p === dora ? otra : principal)).headers);
  const newSession = async (p: Person, title?: string) => (await as(p).post('/assistant/sessions').send({ scope: 'agent', title }).expect(201)).body.id as string;
  const attach = (p: Person, id: string) => as(p).post(`/assistant/sessions/${id}/attachments`).attach('file', Buffer.from('lista'), { filename: 'lista.txt' });
  const newPlan = async (tenantId: string, userId: string, over: Parameters<typeof planData>[0] = {}) =>
    (await owner.agentPlan.create({ data: { ...planData(over), tenantId, userId, steps: { create: [{ ...stepData(1), tenantId }] } } })).id;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'chismoso-aislamiento-'));
    process.env.RESUME_STORAGE_DIR = dir;
    app = await bootApi((b) =>
      b.overrideProvider(CLAUDE_SPAWNER).useValue(() => {
        const child = new FakeChild();
        children.push(child);
        if (!hold) setImmediate(() => child.finish());
        return child as unknown as ClaudeChild;
      }),
    );
    owner = await createOwnerPrisma();
    principal = (await owner.tenant.findFirstOrThrow({ where: { isPrincipal: true } })).id;
    otra = (await createTenant(owner, 'Ajena')).id;
    const person = async (tenantId: string, role: 'dueno' | 'ventas'): Promise<Person> => {
      const u = await createMember(owner, tenantId, await templateRoleId(owner, role));
      return { id: u.id, email: u.email, cookie: await sessionCookie(u.id) };
    };
    ana = await person(principal, 'dueno');
    bea = await person(principal, 'dueno');
    vera = await person(principal, 'ventas');
    omar = await person(principal, 'ventas');
    dora = await person(otra, 'dueno');
  });

  afterAll(async () => {
    for (const c of children) c.finish();
    await cleanupUsers([ana, bea, vera, omar].filter(Boolean).map((p) => p.id));
    await cleanupTenants([otra], dora ? [dora.email] : []);
    await owner?.$disconnect();
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('la API está conectada con el rol de runtime, que no se salta RLS', async () => {
    const [row] = await app.get(PrismaService).$queryRaw<{ u: string; bypass: boolean }[]>`
      SELECT current_user::text AS u, (rolsuper OR rolbypassrls) AS bypass FROM pg_roles WHERE rolname = current_user`;
    expect(row).toEqual({ u: 'chismoso_api', bypass: false });
  });

  describe('conversaciones y adjuntos', () => {
    it('nadie más las lista, abre, continúa, detiene, adjunta ni borra', async () => {
      const id = await newSession(ana, 'Secreto de Ana');
      const row = await owner.assistantSession.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ tenantId: principal, userId: ana.id });
      for (const other of [bea, vera, dora]) {
        const list = await as(other).get('/assistant/sessions').expect(200);
        expect(list.body.map((s: { id: string }) => s.id)).not.toContain(id);
        await as(other).get(`/assistant/sessions/${id}`).expect(404);
        await as(other).post(`/assistant/sessions/${id}/messages`).send({ content: 'hola' }).expect(404);
        await attach(other, id).expect(404);
        await as(other).delete(`/assistant/sessions/${id}/run`).expect(404);
        await as(other).delete(`/assistant/sessions/${id}`).expect(404);
      }
      const mine = await as(ana).get(`/assistant/sessions/${id}`).expect(200);
      expect(mine.body).toMatchObject({ title: 'Secreto de Ana', status: 'IDLE', messages: [] });
      expect((await as(ana).get('/assistant/sessions').expect(200)).body.map((s: { id: string }) => s.id)).toContain(id);
    });

    it('un adjunto ajeno no se puede enviar en una conversación propia', async () => {
      const file = (await attach(ana, await newSession(ana)).expect(201)).body.id as string;
      for (const other of [bea, dora]) {
        const own = await newSession(other);
        await as(other).post(`/assistant/sessions/${own}/messages`).send({ content: 'mira', attachmentIds: [file] }).expect(404);
        expect(await owner.assistantMessage.count({ where: { sessionId: own } })).toBe(0);
      }
    });

    it('la respuesta en curso solo la ve y la detiene su persona, y no deja ninguna transacción abierta', async () => {
      const id = await newSession(ana);
      hold = true;
      const before = children.length;
      const sending = as(ana).post(`/assistant/sessions/${id}/messages`).send({ content: 'algo largo' }).then((r) => r);
      try {
        await until(() => children.length > before, 'arranca Claude');
        expect((await as(ana).get('/assistant/status').expect(200)).body.running).toBe(id);
        expect((await as(bea).get('/assistant/status').expect(200)).body.running).toBeNull();
        await as(bea).delete(`/assistant/sessions/${id}/run`).expect(404);
        await as(dora).delete(`/assistant/sessions/${id}/run`).expect(404);
        const [{ n }] = await owner.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE datname = current_database() AND usename = 'chismoso_api' AND state LIKE 'idle in transaction%'`;
        expect(n).toBe(0);
        await as(ana).delete(`/assistant/sessions/${id}/run`).expect(204);
      } finally {
        hold = false;
        children.at(-1)?.finish();
      }
      expect((await sending).status).toBe(200);
      const messages = await owner.assistantMessage.findMany({ where: { sessionId: id } });
      expect(messages.length).toBeGreaterThan(1);
      expect(messages.every((m) => m.tenantId === principal)).toBe(true);
    });

    it('la auditoría dice quién y qué, sin el título de la conversación', async () => {
      const id = await newSession(ana, 'Título privado');
      await as(ana).delete(`/assistant/sessions/${id}`).expect(204);
      const events = await owner.auditEvent.findMany({ where: { entityId: id }, orderBy: { occurredAt: 'asc' } });
      expect(events.map((e) => [e.action, e.userId, e.origin, e.tenantId])).toEqual([
        ['assistant.session.created', ana.id, 'WEB', principal],
        ['assistant.session.deleted', ana.id, 'WEB', principal],
      ]);
      expect(JSON.stringify(events)).not.toContain('Título privado');
    });
  });

  describe('propuestas', () => {
    it('no las ve ni decide otra persona sin ia.aprobar ni otra empresa', async () => {
      const planId = await newPlan(principal, ana.id, { title: 'Plan reservado', status: 'APPROVED' });
      const created = await (await agentOf(ana)).post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId } }).expect(201);
      const id = created.body.id as string;
      expect(await owner.actionProposal.findUniqueOrThrow({ where: { id } })).toMatchObject({ tenantId: principal, userId: ana.id });
      for (const other of [omar, dora]) {
        expect((await as(other).get('/assistant/proposals').expect(200)).body.map((p: { id: string }) => p.id)).not.toContain(id);
        await as(other).get(`/assistant/proposals/${id}`).expect(404);
        await as(other).post(`/assistant/proposals/${id}/confirm`).expect(other === omar ? 403 : 404);
        await as(other).post(`/assistant/proposals/${id}/reject`).expect(404);
        const notices = await as(other).get('/notifications').expect(200);
        expect(notices.body.map((n: { entityId: string }) => n.entityId)).not.toContain(id);
        const activity = JSON.stringify((await as(other).get('/summary').expect(200)).body.activity);
        expect(activity).not.toContain(id);
      }
      await as(ana).post(`/assistant/proposals/${id}/confirm`).expect(200);
      expect((await owner.agentPlan.findUniqueOrThrow({ where: { id: planId } })).status).toBe('CANCELLED');
      expect((await owner.actionProposal.findUniqueOrThrow({ where: { id } })).decidedBy).toBe(ana.id);
      const audit = await owner.auditEvent.findFirstOrThrow({ where: { entityId: id, action: 'assistant.proposal.confirmed' } });
      expect(audit).toMatchObject({ userId: ana.id, tenantId: principal });
    });

    it('no se propone nada sobre un plan de otra empresa ni de otra persona sin permiso para verlo', async () => {
      const ajeno = await newPlan(otra, dora.id, { status: 'APPROVED' });
      const deVera = await newPlan(principal, vera.id, { status: 'APPROVED' });
      await (await agentOf(ana)).post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId: ajeno } }).expect(404);
      await (await agentOf(omar)).post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId: deVera } }).expect(404);
    });

    it('no se propone nada desde la conversación de otra persona', async () => {
      const session = await newSession(bea);
      const planId = await newPlan(principal, ana.id, { status: 'APPROVED' });
      await (await agentOf(ana)).post('/assistant/proposals').send({ tool: 'cancel_plan', params: { planId }, sessionId: session }).expect(404);
      expect(await owner.actionProposal.count({ where: { sessionId: session } })).toBe(0);
    });
  });

  describe('planes', () => {
    it('cada persona ve los suyos; quien puede aprobar ve los de su empresa; otra empresa, ninguno', async () => {
      const id = await newPlan(principal, vera.id, { title: 'Plan de Vera' });
      const seen = async (p: Person) => {
        const list = await as(p).get('/agent-plans?limit=100').expect(200);
        const one = await as(p).get(`/agent-plans/${id}`);
        return [list.body.items.some((x: { id: string }) => x.id === id), one.status];
      };
      expect(await seen(vera)).toEqual([true, 200]);
      expect(await seen(ana)).toEqual([true, 200]);
      expect(await seen(omar)).toEqual([false, 404]);
      expect(await seen(dora)).toEqual([false, 404]);
      for (const p of [omar, dora]) {
        await as(p).post(`/agent-plans/${id}/reject`).expect(404);
        await as(p).post(`/agent-plans/${id}/cancel`).expect(404);
        const sse = await openSse(app, `/agent-plans/${id}/events`, { cookie: p.cookie, 'x-client-key': webKey() });
        sse.close();
        expect(sse.status).toBe(404);
      }
      await as(dora).post(`/agent-plans/${id}/approve`).send({ hash: 'a'.repeat(64) }).expect(404);
      await as(vera).post(`/agent-plans/${id}/approve`).send({ hash: 'a'.repeat(64) }).expect(403);
      expect((await owner.agentPlan.findUniqueOrThrow({ where: { id } })).status).toBe('PROPOSED');
      await as(vera).post(`/agent-plans/${id}/cancel`).expect(200);
    });

    it('el canal de eventos de todos los planes no lleva los de otra persona ni los de otra empresa', async () => {
      const deVera = await newPlan(principal, vera.id, { status: 'APPROVED' });
      const deDora = await newPlan(otra, dora.id, { status: 'APPROVED' });
      const open = (p: Person) => openSse(app, '/agent-plans/events', { cookie: p.cookie, 'x-client-key': webKey() });
      const [sv, so, sa, sd] = [await open(vera), await open(omar), await open(ana), await open(dora)];
      try {
        await new Promise((r) => setTimeout(r, 300)); // primera lectura de la base
        // Uno por la API (evento en memoria) y otro por la base (sondeo).
        await as(vera).post(`/agent-plans/${deVera}/cancel`).expect(200);
        await owner.agentPlan.update({ where: { id: deDora }, data: { status: 'RUNNING' } });
        await until(() => sv.text().includes(deVera) && sa.text().includes(deVera) && sd.text().includes(deDora), 'eventos propios');
        expect(sv.text()).not.toContain(deDora);
        expect(sa.text()).not.toContain(deDora);
        expect(sd.text()).not.toContain(deVera);
        expect(so.text()).not.toContain('planId');
        expect(sv.text()).not.toContain(principal);
        expect(sv.text()).not.toContain(vera.id);
      } finally {
        for (const s of [sv, so, sa, sd]) s.close();
      }
    });

    it('la actividad global también se limita a lo que cada quien ve', async () => {
      const id = await newPlan(principal, vera.id, { status: 'RUNNING' });
      const plans = async (p: Person) => (await as(p).get('/agent-plans/activity').expect(200)).body.plans.map((x: { id: string }) => x.id);
      expect(await plans(vera)).toContain(id);
      expect(await plans(ana)).toContain(id);
      expect(await plans(omar)).not.toContain(id);
      expect(await plans(dora)).not.toContain(id);
    });
  });

  it('avisos: uno de empresa se lee por persona; uno personal solo lo ve su destinataria', async () => {
    const all = await owner.notification.create({ data: { tenantId: principal, kind: 'RUN_FAILED', title: 'Para todos' } });
    const own = await owner.notification.create({ data: { tenantId: principal, userId: ana.id, kind: 'RUN_FAILED', title: 'Para Ana' } });
    try {
      const read = async (p: Person) =>
        Object.fromEntries((await as(p).get('/notifications?limit=200').expect(200)).body.map((n: { id: string; readAt: string | null }) => [n.id, n.readAt !== null]));
      const unread = async (p: Person) => (await as(p).get('/notifications/unread-count').expect(200)).body.unread as number;
      const beaBefore = await unread(bea);
      await as(ana).post(`/notifications/${all.id}/read`).expect(201);
      await as(ana).post(`/notifications/${all.id}/read`).expect(201); // repetible
      expect(await read(ana)).toMatchObject({ [all.id]: true, [own.id]: false });
      expect((await read(bea))[all.id]).toBe(false);
      expect((await read(bea))[own.id]).toBeUndefined();
      expect(await unread(bea)).toBe(beaBefore);
      await as(bea).post(`/notifications/${own.id}/read`).expect(404);
      await as(dora).post(`/notifications/${all.id}/read`).expect(404);
      expect(await read(dora)).toEqual({});
      expect((await as(ana).post('/notifications/read-all').expect(201)).body.marked).toBeGreaterThanOrEqual(1);
      expect(await unread(ana)).toBe(0);
      expect(await unread(bea)).toBe(beaBefore);
      expect(await owner.auditEvent.count({ where: { action: 'notification.read', entityId: all.id, userId: ana.id } })).toBe(1);
    } finally {
      await owner.notification.deleteMany({ where: { id: { in: [all.id, own.id] } } });
    }
  });

  it('cerebro: es de la empresa; otra no ve, exporta ni corrige sus nodos', async () => {
    const node = await owner.knowledgeNode.create({
      data: { tenantId: principal, userId: ana.id, type: 'Learning', key: 'ais:nota', label: 'Nota de Ingenius', layer: 'STRATEGIC', status: 'PENDING', origin: 'AGENT' },
    });
    expect((await as(bea).get(`/knowledge/nodes/${node.id}`).expect(200)).body.label).toBe('Nota de Ingenius');
    await as(dora).get(`/knowledge/nodes/${node.id}`).expect(404);
    await as(dora).get(`/knowledge/nodes/${node.id}/neighbors`).expect(404);
    await as(dora).patch(`/knowledge/nodes/${node.id}`).send({ decision: 'CONFIRM' }).expect(404);
    for (const path of ['/knowledge/export', '/knowledge/nodes?limit=200', '/knowledge/overview', '/knowledge/context?focus=Nota']) {
      expect(JSON.stringify((await as(dora).get(path).expect(200)).body)).not.toContain('Nota de Ingenius');
    }
    await as(vera).patch(`/knowledge/nodes/${node.id}`).send({ decision: 'CONFIRM' }).expect(403);
    await as(ana).patch(`/knowledge/nodes/${node.id}`).send({ decision: 'CONFIRM' }).expect(200);
    const audit = await owner.auditEvent.findFirstOrThrow({ where: { entityId: node.id, action: 'knowledge.node.confirm' } });
    expect(audit).toMatchObject({ tenantId: principal, userId: ana.id });
  });

  it('ajustes: la parada de emergencia de una empresa no toca a la otra', async () => {
    try {
      await as(dora).post('/system-settings/kill-switch').send({ enabled: true }).expect(201);
      expect((await as(dora).get('/system-settings').expect(200)).body.killSwitch).toBe(true);
      expect((await as(ana).get('/system-settings').expect(200)).body.killSwitch).toBe(false);
      expect(await owner.systemSettings.findUniqueOrThrow({ where: { tenantId: otra } })).toMatchObject({ updatedBy: dora.id });
      await as(vera).post('/system-settings/kill-switch').send({ enabled: true }).expect(403);
    } finally {
      await as(dora).post('/system-settings/kill-switch').send({ enabled: false });
    }
  });

  it('objetivos, ejecuciones, tareas y resumen: nada de otra empresa', async () => {
    const goal = (await as(ana).post('/goals').send({ kind: 'CLIENT', title: 'Objetivo de Ana' }).expect(201)).body;
    expect(goal).toMatchObject({ tenantId: principal, userId: ana.id });
    const task = await owner.backgroundTask.create({ data: { tenantId: principal, userId: ana.id, type: 'ais', idempotencyKey: `ais-${goal.id}`, executor: 'SYSTEM', status: 'FAILED' } });
    const run = await owner.agentRun.create({ data: { tenantId: principal, goalId: goal.id, window: 'ais' } });
    await as(dora).get(`/goals/${goal.id}`).expect(404);
    await as(dora).post(`/goals/${goal.id}/stop`).expect(404);
    await as(omar).get(`/goals/${goal.id}`).expect(404);
    await as(bea).get(`/goals/${goal.id}`).expect(200);
    await as(dora).get(`/agent-runs/${run.id}`).expect(404);
    await as(omar).get(`/agent-runs/${run.id}`).expect(404);
    await as(bea).get(`/agent-runs/${run.id}`).expect(200);
    for (const path of ['/goals', '/agent-runs', `/agent-runs?goalId=${goal.id}`, '/tasks']) {
      const body = JSON.stringify((await as(dora).get(path).expect(200)).body);
      for (const id of [goal.id, run.id, task.id]) expect(body).not.toContain(id);
    }
    const summary = (await as(dora).get('/summary').expect(200)).body;
    expect(summary.health.tasksFailed).toBe(0);
    expect(JSON.stringify(summary)).not.toContain('Objetivo de Ana');
    const events = JSON.stringify((await as(dora).get('/audit?pageSize=200').expect(200)).body);
    expect(events).not.toContain(goal.id);
  });

  it('la auditoría y las tareas no enseñan el texto de planes, objetivos ni ejecuciones de otra persona', async () => {
    // Los servicios que escriben de verdad cada evento; solo Claude es simulado.
    const get = <T>(type: new (...args: never[]) => T) => app.get<T>(type, { strict: false });
    const [db, audit, notifications, settings] = [get(TenantDb), get(AuditService), get(NotificationsService), get(SystemSettingsService)];
    const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';
    const usage = { inputTokens: 1, outputTokens: 1 };
    const claude = {
      enabled: true,
      run: async (o: { systemPrompt: string; prompt: string }) => {
        if (o.systemPrompt.includes('COORDINADOR')) return { text: fence({ decision: 'CONTINUE', reason: 'sigue' }), usage };
        if (o.systemPrompt.includes('PASO ')) return { text: fence({ status: 'NEEDS_CONTEXT', summary: 'TXT-resultado-plan' }), usage };
        if (`${o.systemPrompt}${o.prompt}`.includes('TXT-objetivo-roto')) return { text: '', error: 'TXT-error-ejecucion' };
        return { text: fence({ summary: 'TXT-resumen-ejecucion', progressDelta: 0, suggestions: [{ type: 'other', title: 'TXT-sugerencia', reason: 'r', refs: {} }] }), usage };
      },
    };
    const events = new PlanEventsService();
    const templates = fixtureTemplatesDir();
    const plans = new AgentPlansService(db, audit, events, new PlanProcesses(), templates);
    const orch = new PlanOrchestrator(db, audit, notifications, settings, claude as never, events, new PlanProcesses());
    const runs = new AgentRunsService(db, audit, notifications, settings, get(AccessService), claude as never);
    const me = { tenantId: principal, userId: vera.id, permissions: new Set(['ia.usar']) };

    // Parte de cero: solo trabaja lo de Vera y el presupuesto diario está entero.
    await owner.agentPlan.deleteMany();
    await owner.agentRun.deleteMany();
    await owner.agentGoal.deleteMany();

    const proposed = await plans.createProposed(me, { ...validInput(), title: 'TXT-titulo-propuesto' });
    const planId = await newPlan(principal, vera.id, { title: 'TXT-titulo-plan', status: 'APPROVED' });
    await orch.tick();
    await orch.idle();
    const goals = get(GoalsService);
    const goal = await goals.create(me, { kind: 'CLIENT', title: 'TXT-objetivo' } as never, 'web');
    const broken = await goals.create(me, { kind: 'CLIENT', title: 'TXT-objetivo-roto' } as never, 'web');
    await runs.tick();
    const run = await owner.agentRun.findFirstOrThrow({ where: { goalId: goal.id } });
    const failed = await owner.agentRun.findFirstOrThrow({ where: { goalId: broken.id } });
    await runs.decideSuggestion(me, run.id, 0, 'DISMISSED', 'web');
    const params = { planId };
    const proposal = await owner.actionProposal.create({
      data: { tenantId: principal, userId: vera.id, tool: 'cancel_plan', params, summary: 'TXT-propuesta', risk: 'write', hash: proposalHash('cancel_plan', params), expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await get(ProposalsService).confirm(me, proposal.id, 'web')).error).toContain('no se puede cancelar');

    rmSync(templates, { recursive: true, force: true });

    // Los textos existen: si no, no encontrarlos no diría nada.
    expect((await owner.agentPlan.findUniqueOrThrow({ where: { id: planId } })).summary).toContain('TXT-resultado-plan');
    expect(run.summary).toContain('TXT-resumen-ejecucion');
    expect(failed.error).toContain('TXT-error-ejecucion');

    const audited = async (p: Person) => {
      const items: { action: string; entityId: string; userId: string }[] = [];
      for (let page = 1; ; page++) {
        const { body } = await as(p).get(`/audit?pageSize=100&page=${page}`).expect(200);
        items.push(...body.items);
        if (!body.items.length || items.length >= body.total) return items;
      }
    };
    const tasks = async (p: Person) => (await as(p).get('/tasks').expect(200)).body as { id: string; status: string; error: string | null }[];
    const texts = (body: unknown) => [...new Set(JSON.stringify(body).match(/TXT-[a-z-]+|no se puede cancelar/g) ?? [])];

    const seen = await audited(omar);
    expect(texts(seen)).toEqual([]);
    const taskOf = (list: Awaited<ReturnType<typeof tasks>>) => list.find((t) => t.id === failed.backgroundTaskId);
    expect(texts(await tasks(omar))).toEqual([]);
    expect(taskOf(await tasks(omar))).toMatchObject({ status: 'FAILED', error: null });
    // Su persona y quien puede ver todas las ejecuciones conservan el motivo.
    for (const p of [vera, ana]) expect(taskOf(await tasks(p))?.error).toContain('TXT-error-ejecucion');

    // Quién, qué y sobre qué siguen en la auditoría.
    const actions = (id: string) => seen.filter((e) => e.entityId === id && e.userId === vera.id).map((e) => e.action).sort();
    expect(actions(proposed.id)).toEqual(['agent_plan.proposed']);
    expect(actions(planId)).toEqual(['agent_plan.needs_attention', 'agent_plan.started']);
    expect(actions(goal.id)).toEqual(['agent_goal.created']);
    expect(actions(run.id)).toEqual(['agent_run.completed', 'agent_run.suggestion_dismissed']);
    expect(actions(failed.id)).toEqual(['agent_run.failed']);
    expect(actions(proposal.id)).toEqual(['assistant.proposal.failed']);
  });
});
