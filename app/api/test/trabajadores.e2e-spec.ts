// REQ-098: los trabajadores no tienen sesión. La empresa y la persona salen del
// objetivo, del plan o del evento que procesan. Módulo real del proceso worker,
// conectado como chismoso_api y con Claude simulado.
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { SystemSettingsService } from '../src/core/system-settings/system-settings.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { AgentRunsService } from '../src/modules/agent-runs/agent-runs.service.js';
import { ClaudeRunner } from '../src/modules/agent-runs/claude-runner.js';
import { MAX_RUNNING_STEPS, PlanOrchestrator } from '../src/modules/agent-runs/orchestrator/plan-orchestrator.service.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { WorkerModule } from '../src/worker.module.js';
import { createMember, createTenant, seedTestDb, templateRoleId } from './auth/helpers.js';
import { cleanupTenants, cleanupUsers, createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { principalTenantId } from './helpers/owner-session.js';
import { planData, stepData } from './helpers/plan-data.js';
import { until } from './helpers/sse.js';

type RunOptions = { systemPrompt: string; signal?: AbortSignal };
const json = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';
const usage = { inputTokens: 1, outputTokens: 1 };

describe('Trabajadores por empresa y persona (e2e)', () => {
  let moduleRef: TestingModule;
  let owner: PrismaClient;
  let orch: PlanOrchestrator;
  let principal: string;
  let otra: string;
  // Vera pide y Ana aprueba en la principal; Dora es de otra empresa.
  let ana: { id: string };
  let vera: { id: string };
  let dora: { id: string; email: string };

  let hold = false; // los pasos se quedan trabajando hasta que se abortan
  const working = new Map<string, () => void>(); // título del plan → terminar su paso
  const claude = {
    enabled: true,
    skillInstalled: () => true,
    run: vi.fn(async (o: RunOptions) => {
      if (o.systemPrompt.includes('COORDINADOR')) return { text: json({ decision: 'CONTINUE', reason: 'sigue' }), usage };
      const plan = /Plan [A-Z]\w*/.exec(o.systemPrompt)?.[0];
      if (!plan) return { text: json({ summary: 'hecho', progressDelta: 0, suggestions: [{ type: 'other', title: 'Mirar precios', reason: 'r', refs: {} }] }), usage };
      if (hold) {
        const aborted = await new Promise<boolean>((resolve) => {
          working.set(plan, () => resolve(false));
          o.signal?.addEventListener('abort', () => resolve(true));
        });
        working.delete(plan);
        if (aborted) return { text: '', error: 'cancelled' };
      }
      return { text: json({ status: 'NEEDS_CONTEXT', summary: 'falta un dato' }), usage };
    }),
  };

  const newPlan = async (title: string, tenantId: string, userId: string, approvedBy: string) =>
    (
      await owner.agentPlan.create({
        data: { ...planData({ title, status: 'APPROVED' }), tenantId, userId, approvedBy, approvedAt: new Date(), steps: { create: [{ ...stepData(1), tenantId }] } },
      })
    ).id;
  const statusOf = async (id: string) => (await owner.agentPlan.findUniqueOrThrow({ where: { id } })).status;
  const stepOf = async (planId: string) => (await owner.agentPlanStep.findFirstOrThrow({ where: { planId } })).status;
  const auditOf = (entityId: string) => owner.auditEvent.findMany({ where: { entityId }, orderBy: { occurredAt: 'asc' } });
  const stop = (tenantId: string, killSwitch: boolean) =>
    owner.systemSettings.upsert({ where: { tenantId }, create: { tenantId, autonomyPolicies: {}, budgets: {}, killSwitch }, update: { killSwitch } });

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    seedTestDb();
    process.env.DATABASE_URL = testDbUrl();
    owner = await createOwnerPrisma();
    principal = await principalTenantId(owner);
    otra = (await createTenant(owner, 'Trabajo')).id;
    const dueno = await templateRoleId(owner, 'dueno');
    ana = await createMember(owner, principal, dueno);
    vera = await createMember(owner, principal, await templateRoleId(owner, 'ventas'));
    dora = await createMember(owner, otra, dueno);
    moduleRef = await Test.createTestingModule({ imports: [WorkerModule] }).overrideProvider(ClaudeRunner).useValue(claude).compile();
    orch = moduleRef.get(PlanOrchestrator, { strict: false });
  });

  afterEach(async () => {
    hold = false;
    for (const finish of working.values()) finish();
    await orch.idle();
    await stop(otra, false);
    await owner.agentPlan.deleteMany({ where: { tenantId: { in: [principal, otra] } } });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await moduleRef?.close();
    await owner.knowledgeEdge.deleteMany({ where: { tenantId: principal } });
    await owner.knowledgeNode.deleteMany({ where: { tenantId: principal } });
    await cleanupUsers([ana, vera].filter(Boolean).map((p) => p.id));
    await cleanupTenants([otra], dora ? [dora.email] : []);
    await owner.$disconnect();
  });

  it('una ejecución de un objetivo queda en su empresa y a nombre de su persona', async () => {
    const goal = (tenantId: string, userId: string) => owner.agentGoal.create({ data: { tenantId, userId, kind: 'CLIENT', title: `Objetivo de ${userId}` } });
    const [mine, theirs] = [await goal(principal, vera.id), await goal(otra, dora.id)];
    await moduleRef.get(AgentRunsService, { strict: false }).tick();
    for (const [g, tenantId, userId] of [[mine, principal, vera.id], [theirs, otra, dora.id]] as const) {
      const run = await owner.agentRun.findFirstOrThrow({ where: { goalId: g.id }, include: { backgroundTask: true, steps: true } });
      expect(run).toMatchObject({ tenantId, status: 'COMPLETED', backgroundTask: { tenantId, userId } });
      expect(run.steps.every((s) => s.tenantId === tenantId)).toBe(true);
      expect((await auditOf(run.id)).map((e) => [e.action, e.tenantId, e.userId, e.origin])).toEqual([['agent_run.completed', tenantId, userId, 'ASISTENTE']]);
      expect(await owner.notification.findMany({ where: { entityId: run.id }, select: { tenantId: true, userId: true } })).toEqual([{ tenantId, userId }]);
    }
  });

  it('un plan actúa por quien lo aprobó; sus avisos y su auditoría van a esa persona', async () => {
    const [mine, theirs] = [await newPlan('Plan Vera', principal, vera.id, ana.id), await newPlan('Plan Dora', otra, dora.id, dora.id)];
    await orch.tick();
    await orch.idle();
    for (const [id, tenantId, userId] of [[mine, principal, ana.id], [theirs, otra, dora.id]] as const) {
      expect(await statusOf(id)).toBe('NEEDS_ATTENTION');
      const events = await auditOf(id);
      expect(events.map((e) => e.action)).toEqual(['agent_plan.started', 'agent_plan.needs_attention']);
      expect(events.every((e) => e.tenantId === tenantId && e.userId === userId)).toBe(true);
      expect(await owner.notification.findMany({ where: { entityId: id }, select: { tenantId: true, userId: true } })).toEqual([{ tenantId, userId }]);
    }
  });

  it('un plan caducado se cierra en su empresa, a nombre de quien lo pidió', async () => {
    const plan = await owner.agentPlan.create({ data: { ...planData({ title: 'Plan Viejo', expiresAt: new Date(Date.now() - 1000) }), tenantId: otra, userId: dora.id } });
    await orch.tick();
    expect(await statusOf(plan.id)).toBe('EXPIRED');
    expect(await auditOf(plan.id)).toMatchObject([{ action: 'agent_plan.expired', tenantId: otra, userId: dora.id }]);
  });

  it('la parada de emergencia de una empresa detiene sus pasos y no los de la otra', async () => {
    hold = true;
    const [mine, theirs] = [await newPlan('Plan Vera', principal, vera.id, ana.id), await newPlan('Plan Dora', otra, dora.id, dora.id)];
    await orch.tick();
    await until(() => working.size === 2, 'los dos pasos trabajan');
    await stop(otra, true);
    await orch.tick();
    await until(() => !working.has('Plan Dora'), 'se detiene el de Dora');
    await until(async () => (await stepOf(theirs)) === 'PENDING', 'el paso de Dora espera');
    expect(working.has('Plan Vera')).toBe(true);
    expect(await stepOf(mine)).toBe('RUNNING');
  });

  it('el tope de pasos a la vez es de todas las empresas juntas', async () => {
    hold = true;
    const ids = [
      await newPlan('Plan Uno', principal, vera.id, ana.id),
      await newPlan('Plan Dos', otra, dora.id, dora.id),
      await newPlan('Plan Tres', otra, dora.id, dora.id),
    ];
    await orch.tick();
    await until(() => working.size === MAX_RUNNING_STEPS, 'se llena el cupo');
    await orch.tick();
    // Primero los más antiguos, sean de la empresa que sean.
    expect(await Promise.all(ids.map(stepOf))).toEqual(['RUNNING', 'RUNNING', 'PENDING']);
  });

  it('el fallo de una empresa no detiene el trabajo de las demás', async () => {
    const settings = moduleRef.get(SystemSettingsService, { strict: false });
    const real = settings.get.bind(settings);
    const spy = vi.spyOn(settings, 'get').mockImplementation(async (tenantId) => {
      if (tenantId === principal) throw new Error('ajustes rotos');
      return real(tenantId);
    });
    try {
      const [mine, theirs] = [await newPlan('Plan Vera', principal, vera.id, ana.id), await newPlan('Plan Dora', otra, dora.id, dora.id)];
      await orch.tick();
      await orch.idle();
      expect([await statusOf(mine), await statusOf(theirs)]).toEqual(['APPROVED', 'NEEDS_ATTENTION']);
    } finally {
      spy.mockRestore();
    }
  });

  it('el extractor lleva cada plan al cerebro de su empresa, a nombre de su persona', async () => {
    const [mine, theirs] = [await newPlan('Plan Vera', principal, vera.id, ana.id), await newPlan('Plan Dora', otra, dora.id, dora.id)];
    for (const [entityId, tenantId, userId] of [[mine, principal, vera.id], [theirs, otra, dora.id]] as const) {
      await owner.auditEvent.create({ data: { tenantId, userId, actorType: 'PERSON', action: 'agent_plan.approved', entityType: 'AgentPlan', entityId } });
    }
    const ledger = moduleRef.get(KnowledgeLedger, { strict: false });
    while ((await ledger.tick()).ingested > 0);
    for (const [id, tenantId, userId] of [[mine, principal, vera.id], [theirs, otra, dora.id]] as const) {
      expect(await owner.knowledgeNode.findMany({ where: { refEntityId: id }, select: { tenantId: true, userId: true, label: true } })).toMatchObject([{ tenantId, userId }]);
      expect(await owner.knowledgeEvent.findFirst({ where: { payload: { path: ['entityId'], equals: id } } })).toMatchObject({ tenantId, userId, type: 'PLAN_CHANGED' });
    }
  });
});
