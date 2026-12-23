import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fakeIdentity } from '../../assistant/runtime/fake-identity.js';
import { ClaudeRunner } from '../claude-runner.js';
import { AgentPlansService } from '../plans/agent-plans.service.js';
import { PlanEventsService, type PlanEvent } from '../plans/plan-events.service.js';
import { planFakeDb } from '../plans/plan-fake-db.js';
import { PlanProcesses } from '../plans/plan-processes.js';
import { fixtureTemplatesDir, validInput } from '../plans/plan-fixtures.js';
import { PLAN_TICK_LOCK_KEY, PlanOrchestrator } from './plan-orchestrator.service.js';
import { fakeTenantDb, viewer, TENANT, WHO } from '../../../core/prisma/fake-tenant-db.js';

const ME = viewer('ia.aprobar');

// Una acción de propuesta mínima: el catálogo real necesita BD para preparar.
vi.mock('../../assistant/proposals/proposal-actions.js', () => ({
  proposalAction: (name: string) =>
    name === 'demo_action' ? { suggestedByAgent: true, schema: z.object({ itemId: z.string() }), prepare: async (p: { itemId: string }) => ({ summary: 'Guardar algo', risk: p.itemId.startsWith('d') ? 'destructive' : 'write' }) } : undefined,
}));

interface Info {
  kind: 'step' | 'coordinator';
  order?: number;
  system: string;
  args: string[];
}
type Reply = { text: string; tools?: string[]; results?: { id: string; isError?: boolean; text: string }[]; error?: string; usage?: { input_tokens: number; output_tokens: number } };

const fence = (o: unknown) => '```json\n' + JSON.stringify(o) + '\n```';
const rep = (status = 'DONE', extra: Record<string, unknown> = {}) => fence({ status, summary: 'ok', findings: [], refs: {}, outOfScope: [], ...extra });
const decision = (d: string, extra: Record<string, unknown> = {}) => fence({ decision: d, reason: 'motivo', ...extra });

function setup(handler: (i: Info) => Promise<Reply> | Reply, opts: { killSwitch?: boolean; budgets?: Record<string, number>; spawnThrows?: (i: Info) => boolean } = {}) {
  const db = planFakeDb();
  const spawned: Info[] = [];
  const killed: Info[] = [];
  const spawner = (_cmd: string, args: string[], o: { input: string }) => {
    const system = args[args.indexOf('--system-prompt') + 1];
    const order = /PASO (\d+)/.exec(system)?.[1];
    const info: Info = { kind: system.includes('COORDINADOR') ? 'coordinator' : 'step', order: order ? Number(order) : undefined, system, args };
    void o;
    if (opts.spawnThrows?.(info)) throw new Error('spawn roto');
    spawned.push(info);
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => (killed.push(info), true) });
    void Promise.resolve(handler(info)).then((r) => {
      child.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: r.text }] } }) + '\n');
      if (r.tools) child.stdout.write(JSON.stringify({ type: 'assistant', message: { content: r.tools.map((n, k) => ({ type: 'tool_use', id: `tu${k}`, name: `mcp__chismoso__${n}`, input: { q: n } })) } }) + '\n');
      if (r.results) child.stdout.write(JSON.stringify({ type: 'user', message: { content: r.results.map((x) => ({ type: 'tool_result', tool_use_id: x.id, is_error: x.isError ?? false, content: x.text })) } }) + '\n');
      child.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', usage: r.usage ?? { input_tokens: 10, output_tokens: 5 } }) + '\n');
      setImmediate(() => child.emit('close', r.error ? 1 : 0));
    });
    return child;
  };
  const config = { get: (k: string) => (k === 'ASSISTANT_PLUGIN_DIR' ? '' : k === 'AGENT_TIMEOUT_MS' ? '5000' : undefined) };
  const claude = new ClaudeRunner(config as never, spawner as never, fakeIdentity());
  const settings = {
    get: vi.fn(async () => ({ killSwitch: opts.killSwitch ?? false, budgets: { claudeRunsPerDay: 100, tokensPerDay: 1_000_000, ...opts.budgets } })),
  };
  const events = new PlanEventsService();
  const seen: PlanEvent[] = [];
  events.events$.subscribe((e) => seen.push(e));
  const processes = new PlanProcesses();
  const planSvc = new AgentPlansService(fakeTenantDb(db.prisma), db.audit as never, events, processes, fixtureTemplatesDir());
  const orch = new PlanOrchestrator(fakeTenantDb(db.prisma), db.audit as never, db.notificationsService as never, settings as never, claude, events, processes);
  const approvedPlan = async (mod: (i: ReturnType<typeof validInput>) => void = () => undefined) => {
    const input = validInput();
    mod(input);
    const p = await planSvc.createProposed(WHO, input);
    await planSvc.approve(ME, p.id, p.hash);
    return p.id;
  };
  const run = async () => {
    await orch.tick();
    await orch.idle();
  };
  return { ...db, opts, orch, spawned, killed, settings, seen, planSvc, processes, approvedPlan, run };
}

const stepStatuses = (t: { steps: Record<string, any>[] }) => t.steps.map((s) => s.status);
const planOf = (t: { plans: Record<string, any>[] }, i = 0) => t.plans[i];

// Respuestas por defecto: pasos DONE y coordinador CONTINUE.
const ok = (i: Info): Reply => ({ text: i.kind === 'coordinator' ? decision('CONTINUE') : rep() });

// Silencia el ruido de Logger (warn/error esperados) sin cambiar lo que se comprueba.
beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});
afterEach(() => void vi.restoreAllMocks());

describe('PlanOrchestrator', () => {
  let t: ReturnType<typeof setup>;

  it('no lanza nada con el killSwitch activo', async () => {
    t = setup(ok, { killSwitch: true });
    await t.approvedPlan();
    await t.run();
    expect(t.spawned).toHaveLength(0);
    expect(stepStatuses(t)).toEqual(['PENDING', 'PENDING', 'PENDING']);
  });

  it('respeta olas y dependencias, usa un coordinador sin tools entre olas y termina DONE', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE', { summary: 'Resumen final' }) } : { text: rep() }));
    const id = await t.approvedPlan();
    await t.run();
    // Ola 1: los pasos 1 y 2; el 3 espera. Después, el coordinador de la ola.
    expect(t.spawned.filter((s) => s.kind === 'step').map((s) => s.order).sort((a, b) => a! - b!)).toEqual([1, 2]);
    expect(t.spawned.at(-1)!.kind).toBe('coordinator');
    expect(t.spawned.at(-1)!.args[t.spawned.at(-1)!.args.indexOf('--allowedTools') + 1] ?? '').not.toMatch(/mcp__|WebSearch|Skill/);
    expect(stepStatuses(t)).toEqual(['DONE', 'DONE', 'PENDING']);
    expect(planOf(t).status).toBe('RUNNING');
    await t.run();
    expect(t.spawned.filter((s) => s.kind === 'step').map((s) => s.order).sort((a, b) => a! - b!)).toEqual([1, 2, 3]);
    expect(stepStatuses(t)[0]).toBe('DONE'); // la ola 1 (un tick) termina pese al fallo
    expect(planOf(t)).toMatchObject({ id, status: 'DONE', summary: 'Resumen final', claudeCalls: 5 });
    expect(planOf(t).tokensUsed).toBe(75);
    expect(t.steps[0]).toMatchObject({ claudeCalls: 1, tokensUsed: 15 });
    expect(t.audits.some((a) => a.entityType === 'AgentPlan' && a.action === 'agent_plan.done')).toBe(true);
    expect(t.seen.some((e) => e.planId === id && e.type === 'plan.status' && e.status === 'DONE')).toBe(true);
  });

  it('el paso lleva el prompt de subagente: rol, instrucciones, límites y formato de informe; tools del tipo', async () => {
    t = setup(ok);
    await t.approvedPlan();
    await t.run();
    const s1 = t.spawned.find((s) => s.order === 1)!;
    expect(s1.system).toContain('busca');
    expect(s1.system).toContain('knowledge_context');
    expect(s1.system).toContain('outOfScope');
    expect(s1.args[s1.args.indexOf('--max-turns') + 1]).toBe('10'); // min(20, maxTurnsPerStep 10)
    expect(s1.args[s1.args.indexOf('--allowedTools') + 1]).toContain('mcp__chismoso__knowledge_context');
    const s2 = t.spawned.find((s) => s.order === 2)!;
    expect(s2.args[s2.args.indexOf('--allowedTools') + 1]).not.toContain('mcp__chismoso__');
  });

  it('como máximo 2 pasos RUNNING en todo el sistema', async () => {
    const gates: (() => void)[] = [];
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : new Promise<Reply>((r) => gates.push(() => r({ text: rep() })))));
    await t.approvedPlan();
    await t.approvedPlan();
    await t.orch.tick();
    expect(t.steps.filter((s) => s.status === 'RUNNING')).toHaveLength(2);
    expect(t.spawned.filter((s) => s.kind === 'step')).toHaveLength(2);
    await t.orch.tick(); // no lanza más mientras haya 2 en marcha
    expect(t.spawned.filter((s) => s.kind === 'step')).toHaveLength(2);
    gates.splice(0).forEach((g) => g());
    await t.orch.idle();
    await t.orch.tick();
    expect(t.steps.filter((s) => s.status === 'RUNNING')).toHaveLength(2);
    expect(t.spawned.filter((s) => s.kind === 'step')).toHaveLength(4);
    gates.splice(0).forEach((g) => g());
    await t.orch.idle();
  });

  it('presupuesto del plan agotado: el plan se cierra, los pendientes pasan a SKIPPED y se notifica una vez', async () => {
    t = setup(ok);
    await t.approvedPlan((i) => (i.budget.maxClaudeCalls = 1));
    await t.run();
    expect(t.spawned.filter((s) => s.kind === 'step')).toHaveLength(1);
    await t.run();
    await t.run();
    expect(t.spawned.filter((s) => s.kind === 'step')).toHaveLength(1);
    expect(stepStatuses(t)).toEqual(['DONE', 'SKIPPED', 'SKIPPED']);
    expect(planOf(t).status).toBe('FAILED');
    expect(planOf(t).summary).toContain('Presupuesto del plan agotado');
    expect(t.notifications.filter((n) => n.kind === 'BUDGET_EXHAUSTED')).toHaveLength(1);
  });

  it('presupuesto diario agotado: no lanza y notifica una vez', async () => {
    t = setup(ok, { budgets: { claudeRunsPerDay: 0 } });
    await t.approvedPlan();
    await t.run();
    await t.run();
    expect(t.spawned).toHaveLength(0);
    expect(planOf(t).status).toBe('APPROVED');
    expect(t.notifications.filter((n) => n.kind === 'BUDGET_EXHAUSTED')).toHaveLength(1);
  });

  it('presupuesto de tiempo agotado: cierra el plan y notifica', async () => {
    t = setup(ok);
    await t.approvedPlan();
    t.plans[0].status = 'RUNNING';
    t.plans[0].startedAt = new Date(Date.now() - 31 * 60_000);
    await t.run();
    expect(t.spawned).toHaveLength(0);
    expect(planOf(t)).toMatchObject({ status: 'FAILED' });
    expect(planOf(t).summary).toContain('Presupuesto del plan agotado');
    expect(stepStatuses(t)).toEqual(['SKIPPED', 'SKIPPED', 'SKIPPED']);
    expect(t.notifications).toHaveLength(1);
  });

  it('informe inválido o ausente: el paso queda FAILED con error', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: i.order === 1 ? 'sin json' : fence({ status: 'NOPE' }) }));
    await t.approvedPlan();
    await t.run();
    expect(stepStatuses(t).slice(0, 2)).toEqual(['FAILED', 'FAILED']);
    expect(t.steps[0].error).toMatch(/informe/i);
  });

  it('un paso FAILED sin reintento deja el plan FAILED (los dependientes, SKIPPED)', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: i.order === 1 ? 'roto' : rep() }));
    await t.approvedPlan();
    await t.run();
    await t.run();
    expect(stepStatuses(t)).toEqual(['FAILED', 'DONE', 'SKIPPED']);
    expect(planOf(t).status).toBe('FAILED');
  });

  it('error del proceso: FAILED con el error', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: '', error: 'boom' }));
    await t.approvedPlan();
    await t.run();
    expect(t.steps[0]).toMatchObject({ status: 'FAILED' });
    expect(t.steps[0].error).toMatch(/boom|exit 1/);
  });

  it('cada outOfScope crea una ActionProposal PENDING y el plan sigue', async () => {
    t = setup((i) =>
      i.kind === 'coordinator'
        ? { text: decision('CONTINUE') }
        : { text: rep('DONE_WITH_CONCERNS', { outOfScope: [{ tool: 'demo_action', params: { itemId: 'c1' }, reason: 'encaja' }, { tool: 'tool_inexistente', params: {}, reason: 'x' }] }) },
    );
    await t.approvedPlan();
    await t.run();
    expect(t.proposals).toHaveLength(1);
    expect(t.proposals[0]).toMatchObject({ status: 'PENDING', tool: 'demo_action', params: { itemId: 'c1' } });
    expect(t.proposals[0].sessionId).toContain(planOf(t).id);
    expect(stepStatuses(t).slice(0, 2)).toEqual(['DONE_WITH_CONCERNS', 'DONE_WITH_CONCERNS']);
    expect(t.proposals).toHaveLength(1); // misma acción de dos pasos: una sola propuesta
    await t.run();
    expect(stepStatuses(t)[2]).toBe('DONE_WITH_CONCERNS');
  });

  it('un paso NEEDS_CONTEXT o BLOCKED guarda ese estado y no desbloquea a sus dependientes', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: rep(i.order === 1 ? 'BLOCKED' : 'DONE') }));
    await t.approvedPlan();
    await t.run();
    await t.run();
    expect(stepStatuses(t)).toEqual(['BLOCKED', 'DONE', 'SKIPPED']);
    expect(planOf(t).status).toBe('NEEDS_ATTENTION');
    expect(planOf(t).summary).toMatch(/Requiere atención: paso 1 \(BLOCKED\): ok/);
    expect(t.notifications.filter((n) => n.dedupeKey === `plan-attention:${planOf(t).id}`)).toHaveLength(1);
    expect(t.audits.some((a) => a.action === 'agent_plan.needs_attention')).toBe(true);
  });

  it('coordinador STOP: pasos restantes SKIPPED y plan DONE con el motivo como summary', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('STOP', { reason: 'ya basta' }) } : { text: rep() }));
    await t.approvedPlan();
    await t.run();
    expect(stepStatuses(t)).toEqual(['DONE', 'DONE', 'SKIPPED']);
    expect(planOf(t)).toMatchObject({ status: 'DONE', summary: 'Detenido por el coordinador: ya basta' });
  });

  it('coordinador RETRY_STEP: relanza ese paso una sola vez', async () => {
    let attempts = 0;
    t = setup((i) => {
      if (i.kind === 'coordinator') return { text: decision('RETRY_STEP', { stepOrder: 1 }) };
      if (i.order === 1) return { text: ++attempts === 1 ? 'roto' : rep() };
      return { text: rep() };
    });
    await t.approvedPlan((i) => (i.budget.maxClaudeCalls = 6));
    await t.run(); // ola 1: paso 1 FAILED, coordinador pide reintento
    expect(t.steps[0].status).toBe('PENDING');
    await t.run(); // reintento del 1 (DONE); coordinador pide RETRY otra vez: ya no se admite
    expect(attempts).toBe(2);
    expect(t.steps[0].status).toBe('DONE');
    await t.run();
    expect(attempts).toBe(2);
    expect(stepStatuses(t)[0]).toBe('DONE'); // la ola 1 (un tick) termina pese al fallo
  });

  it('RETRY_STEP sobre un paso ya reintentado se ignora (como CONTINUE)', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('RETRY_STEP', { stepOrder: 1 }) } : { text: i.order === 1 ? 'roto' : rep() }), {});
    await t.approvedPlan((i) => (i.budget.maxClaudeCalls = 6));
    await t.run();
    await t.run();
    await t.run();
    expect(t.spawned.filter((s) => s.order === 1)).toHaveLength(2);
    expect(t.steps[0].status).toBe('FAILED');
    expect(planOf(t).status).toBe('FAILED');
  });

  it('recover: pasos RUNNING huérfanos vuelven a PENDING y se relanzan', async () => {
    t = setup(ok);
    await t.approvedPlan();
    t.plans[0].status = 'RUNNING';
    t.plans[0].startedAt = new Date();
    t.steps[0].status = 'RUNNING';
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await t.orch.recover();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(t.steps[0].status).toBe('PENDING');
    await t.run();
    expect(t.spawned.filter((s) => s.kind === 'step').map((s) => s.order)).toContain(1);
  });

  it('un paso cancelado desde otro proceso aborta el claude en curso', async () => {
    const releases: (() => void)[] = [];
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : new Promise<Reply>((r) => void releases.push(() => r({ text: rep() })))));
    await t.approvedPlan();
    await t.orch.tick();
    await vi.waitFor(() => expect(t.spawned).toHaveLength(2));
    t.steps[0].status = 'CANCELLED';
    await t.orch.tick();
    expect(t.killed.map((k) => k.order)).toEqual([1]);
    expect(t.steps[0].status).toBe('CANCELLED');
    releases.forEach((r) => r());
    await t.orch.idle();
  });

  it('carrera cancel/launch: un plan cancelado entre la lectura y la reserva no lanza nada', async () => {
    t = setup(ok);
    const id = await t.approvedPlan();
    t.prisma.agentPlanStep.count.mockImplementationOnce(async () => {
      await t.planSvc.cancel(ME, id);
      return 0;
    });
    await t.run();
    expect(t.spawned).toHaveLength(0);
    expect(planOf(t).status).toBe('CANCELLED');
    expect(stepStatuses(t)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
  });

  it('cuenta y reserva bajo pg_advisory_xact_lock con clave fija', async () => {
    t = setup(ok);
    await t.approvedPlan();
    await t.run();
    const calls = t.prisma.$executeRaw.mock.calls as unknown as [string[], number][];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0][0].join('?')).toContain('pg_advisory_xact_lock');
    expect(calls[0][1]).toBe(PLAN_TICK_LOCK_KEY);
  });

  it('la ola siguiente espera a la decisión del coordinador guardada en BD', async () => {
    let decide!: () => void;
    t = setup((i) => (i.kind === 'coordinator' ? new Promise<Reply>((r) => (decide = () => r({ text: decision('CONTINUE') }))) : { text: rep() }));
    await t.approvedPlan();
    await t.orch.tick();
    await new Promise((r) => setTimeout(r, 20)); // pasos hechos, coordinador pendiente
    expect(stepStatuses(t)).toEqual(['DONE', 'DONE', 'PENDING']);
    await t.orch.tick();
    expect(t.spawned.filter((s) => s.order === 3)).toHaveLength(0);
    decide();
    await t.orch.idle();
    expect(t.steps[0].report.waveCoordinated).toBe(true);
    await t.orch.tick();
    expect(t.spawned.filter((s) => s.order === 3)).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 20));
    decide(); // coordinador de la ola 2
    await t.orch.idle();
  });

  it('una ola terminada sin decisión (caída) se coordina en el siguiente tick', async () => {
    t = setup(ok);
    await t.approvedPlan();
    t.plans[0].status = 'RUNNING';
    t.plans[0].startedAt = new Date();
    t.steps[0].status = 'DONE';
    t.steps[1].status = 'DONE';
    await t.run();
    expect(t.spawned[0].kind).toBe('coordinator');
    await t.run();
    expect(t.spawned.some((s) => s.order === 3)).toBe(true);
  });

  it('si el lanzamiento revienta, el paso queda FAILED y no RUNNING', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: rep() }), { spawnThrows: (i) => i.order === 1 });
    await t.approvedPlan();
    await t.run();
    expect(t.steps[0].status).toBe('FAILED');
    expect(t.steps[0].error).toMatch(/spawn roto/);
    expect(t.steps[1].status).toBe('DONE');
  });

  it('ejecuta lo aprobado: las tools salen del paso, nunca se añaden otras', async () => {
    t = setup(ok);
    await t.approvedPlan();
    t.steps[0].tools = ['knowledge_context', 'herramienta_vieja'];
    t.steps[0].skills = [];
    await t.run();
    const allowed = t.spawned.find((s) => s.order === 1)!.args;
    const v = allowed[allowed.indexOf('--allowedTools') + 1];
    expect(v).toContain('mcp__chismoso__knowledge_context');
    expect(v).not.toContain('knowledge_neighbors');
    expect(v).not.toContain('herramienta_vieja');
    expect(v).not.toContain('Skill');
  });

  it('recover: a la 3.ª recuperación el paso pasa a FAILED y un proceso vivo no se toca', async () => {
    t = setup(ok);
    await t.approvedPlan();
    t.plans[0].status = 'RUNNING';
    t.plans[0].startedAt = new Date();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    t.steps[0].status = 'RUNNING';
    t.steps[0].report = { recoveries: 2 };
    t.steps[1].status = 'RUNNING';
    t.processes.register(TENANT, planOf(t).id, t.steps[1].id, new AbortController());
    await t.orch.recover();
    warn.mockRestore();
    expect(t.steps[0]).toMatchObject({ status: 'FAILED' });
    expect(t.steps[0].error).toMatch(/3 veces/);
    expect(t.steps[1].status).toBe('RUNNING');
  });

  it('un plan PROPOSED caducado pasa a EXPIRED con auditoría', async () => {
    t = setup(ok);
    const p = await t.planSvc.createProposed(WHO, validInput());
    t.plans[0].expiresAt = new Date(Date.now() - 1000);
    await t.orch.tick();
    expect(t.plans[0].status).toBe('EXPIRED');
    expect(t.audits.filter((a) => a.entityId === p.id && a.action === 'agent_plan.expired')).toHaveLength(1);
    expect(t.seen.some((e) => e.planId === p.id && e.status === 'EXPIRED')).toBe(true);
  });

  it('decisión inválida del coordinador: se trata como CONTINUE y deja evento y auditoría INVALID', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: 'no sé' } : { text: rep() }));
    const id = await t.approvedPlan();
    await t.run();
    expect(t.seen.some((e) => e.planId === id && e.type === 'wave.coordinated' && e.status === 'INVALID')).toBe(true);
    expect(t.audits.some((a) => a.action === 'agent_plan.coordinator' && a.after.outcome === 'INVALID')).toBe(true);
    await t.run();
    expect(t.spawned.some((s) => s.order === 3)).toBe(true);
  });

  it('coordinador omitido por presupuesto: evento y auditoría SKIPPED_BUDGET', async () => {
    t = setup(ok);
    const id = await t.approvedPlan((i) => (i.budget.maxClaudeCalls = 2));
    await t.run();
    expect(t.spawned.filter((s) => s.kind === 'coordinator')).toHaveLength(0);
    expect(t.seen.some((e) => e.planId === id && e.type === 'wave.coordinated' && e.status === 'SKIPPED_BUDGET')).toBe(true);
    expect(t.audits.some((a) => a.action === 'agent_plan.coordinator' && a.after.outcome === 'SKIPPED_BUDGET')).toBe(true);
  });

  it('emite eventos de plan y de paso en orden', async () => {
    t = setup(ok);
    const id = await t.approvedPlan();
    await t.run();
    await t.run();
    const mine = t.seen.filter((e) => e.planId === id).map((e) => `${e.type}:${e.stepOrder ?? '-'}:${e.status}`);
    expect(mine).toContain('plan.status:-:RUNNING');
    expect(mine).toContain('step.status:1:RUNNING');
    expect(mine).toContain('step.status:1:DONE');
    expect(mine).toContain('wave.coordinated:-:CONTINUE');
    expect(mine.at(-1)).toBe('plan.status:-:DONE');
  });

  it('outOfScope: excluye destructive, topa en 10 por plan y registra lo descartado', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const items = [
      { tool: 'demo_action', params: { itemId: 'd-destructiva' }, reason: 'x' },
      ...Array.from({ length: 12 }, (_, n) => ({ tool: 'demo_action', params: { itemId: `c${n}` }, reason: 'x' })),
    ];
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: rep('DONE', { outOfScope: i.order === 1 ? items : [] }) }));
    await t.approvedPlan();
    await t.run();
    expect(t.proposals).toHaveLength(10);
    expect(t.proposals.some((p) => p.params.itemId === 'd-destructiva')).toBe(false);
    const msgs = warn.mock.calls.map((c) => String(c[0]));
    expect(msgs.some((m) => m.includes('riesgo destructive'))).toBe(true);
    expect(msgs.some((m) => m.includes('tope de 10'))).toBe(true);
    warn.mockRestore();
  });

  it('un paso cancelado sigue sumando sus tokens', async () => {
    let release!: () => void;
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : new Promise<Reply>((r) => (i.order === 1 ? (release = () => r({ text: rep() })) : undefined))));
    await t.approvedPlan();
    await t.orch.tick();
    t.steps[0].status = 'CANCELLED';
    release();
    for (let n = 0; n < 5; n++) await new Promise((r) => process.nextTick(r));
    await t.orch.tick();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.steps[0].status).toBe('CANCELLED');
    expect(t.steps[0].tokensUsed).toBe(15);
  });

  it('parada de emergencia: aborta los claude en curso y deja sus pasos PENDING (no FAILED)', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : new Promise<Reply>(() => undefined)));
    await t.approvedPlan();
    await t.orch.tick();
    expect(t.steps.filter((s) => s.status === 'RUNNING')).toHaveLength(2);
    t.opts.killSwitch = true;
    await t.orch.tick();
    await t.orch.idle();
    expect(t.killed.map((k) => k.order).sort((a, b) => Number(a) - Number(b))).toEqual([1, 2]);
    expect(stepStatuses(t)).toEqual(['PENDING', 'PENDING', 'PENDING']);
    expect(t.steps[0].error).toBeNull();
    expect(t.steps[0].startedAt).toBeNull();
    // Al desactivarla se reanudan.
    t.opts.killSwitch = false;
    t.spawned.length = 0;
    await t.orch.tick();
    expect(t.spawned.filter((s) => s.kind === 'step')).toHaveLength(2);
  });

  it('con la parada activa, al terminar un paso no se llama al coordinador; se coordina al desactivarla', async () => {
    const gates: (() => void)[] = [];
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : new Promise<Reply>((r) => gates.push(() => r({ text: rep() })))));
    await t.approvedPlan();
    await t.orch.tick();
    t.opts.killSwitch = true;
    gates.forEach((g) => g());
    await t.orch.idle();
    expect(stepStatuses(t)).toEqual(['DONE', 'DONE', 'PENDING']);
    expect(t.spawned.filter((s) => s.kind === 'coordinator')).toHaveLength(0);
    await t.orch.tick(); // sigue activa: nada
    expect(t.spawned.filter((s) => s.kind === 'coordinator')).toHaveLength(0);
    t.opts.killSwitch = false;
    await t.run();
    expect(t.spawned.filter((s) => s.kind === 'coordinator')).toHaveLength(1);
  });

  it('la parada aborta también al coordinador en curso', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? new Promise<Reply>(() => undefined) : { text: rep() }));
    await t.approvedPlan();
    await t.orch.tick();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.spawned.some((s) => s.kind === 'coordinator')).toBe(true);
    t.opts.killSwitch = true;
    await t.orch.tick();
    await t.orch.idle();
    expect(t.killed.some((k) => k.kind === 'coordinator')).toBe(true);
    expect(t.steps[0].report.waveCoordinated).toBeUndefined();
  });

  it('tope por tool: al pasarse mata el paso; con informe previo queda DONE_WITH_CONCERNS', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: rep(), tools: i.order === 1 ? ['knowledge_context', 'knowledge_context', 'knowledge_context', 'knowledge_context'] : [] }));
    await t.approvedPlan(); // limits: knowledge_context 3
    await t.run();
    expect(t.killed.map((k) => k.order)).toEqual([1]);
    expect(t.steps[0].status).toBe('DONE_WITH_CONCERNS');
    expect(t.steps[0].report.toolUsage).toEqual({ knowledge_context: 4 });
    expect(JSON.stringify(t.steps[0].report.findings)).toContain('tope de knowledge_context superado');
  });

  it('tope por tool sin informe: FAILED con «tope de <tool> superado»', async () => {
    t = setup((i) => (i.kind === 'coordinator' ? { text: decision('CONTINUE') } : { text: i.order === 1 ? 'trabajando' : rep(), tools: i.order === 1 ? Array(4).fill('knowledge_context') : [] }));
    await t.approvedPlan();
    await t.run();
    expect(t.steps[0]).toMatchObject({ status: 'FAILED', error: 'tope de knowledge_context superado' });
  });

  it('el tope suma todo el plan, no solo el paso; una tool sin tope no se limita', async () => {
    t = setup((i) => {
      if (i.kind === 'coordinator') return { text: decision('CONTINUE') };
      if (i.order === 1) return { text: rep(), tools: [...Array(8).fill('propose_knowledge'), ...Array(30).fill('system_health')] };
      if (i.order === 3) return { text: rep(), tools: Array(3).fill('propose_knowledge') };
      return { text: rep() };
    });
    await t.approvedPlan((i) => (i.limits = { propose_knowledge: 10 }));
    await t.run();
    expect(t.steps[0].status).toBe('DONE');
    await t.run();
    expect(t.steps[2].status).toBe('DONE_WITH_CONCERNS'); // 8 + 3 > 10
    expect(t.killed.map((k) => k.order)).toEqual([3]);
  });

  it('las tools fuera del tooling aprobado no están en --allowedTools (no pueden ejecutarse)', async () => {
    t = setup(ok);
    await t.approvedPlan();
    await t.run();
    const s2 = t.spawned.find((s) => s.order === 2)!; // investigador-web: sin tools de Chismoso
    expect(s2.args[s2.args.indexOf('--allowedTools') + 1]).not.toContain('mcp__chismoso__');
    const s1 = t.spawned.find((s) => s.order === 1)!;
    expect(s1.args[s1.args.indexOf('--allowedTools') + 1]).not.toContain('send_mail');
  });
  it('registra la acción en curso del subagente con throttle y la limpia al terminar el paso', async () => {
    let release!: () => void;
    t = setup((i) => (i.order === 1 ? new Promise<Reply>((r) => (release = () => r({ text: rep(), tools: ['knowledge_neighbors', 'system_health'] }))) : { text: i.kind === 'coordinator' ? decision('CONTINUE') : rep() }));
    await t.approvedPlan();
    await t.orch.tick();
    await new Promise((r) => setTimeout(r, 10));
    const writes: unknown[] = [];
    const orig = t.prisma.agentPlanStep.updateMany;
    t.prisma.agentPlanStep.updateMany = vi.fn(async (a: { data: Record<string, unknown> }) => {
      if ('currentAction' in a.data) writes.push(a.data.currentAction);
      return orig(a as never);
    }) as never;
    release();
    await t.orch.idle();
    // Dos tools en el mismo instante: una sola escritura (throttle) y la limpieza final a null.
    expect(writes.filter((w) => w !== null)).toEqual(['knowledge_neighbors']);
    expect(writes.at(-1)).toBeNull();
    expect(t.steps.every((s) => !s.currentAction)).toBe(true);
  });
  it('si falla limpiar la acción, el paso se cierra igual con su estado real', async () => {
    t = setup(ok);
    await t.approvedPlan();
    const orig = t.prisma.agentPlanStep.updateMany;
    t.prisma.agentPlanStep.updateMany = vi.fn(async (a: { data: Record<string, unknown> }) => {
      if ('currentAction' in a.data && a.data.currentAction === null && !('status' in a.data)) throw new Error('db down');
      return orig(a as never);
    }) as never;
    await t.run();
    expect(stepStatuses(t)[0]).toBe('DONE'); // la ola 1 (un tick) termina pese al fallo
  });
});

describe('PlanOrchestrator · registro de acciones por subagente', () => {
  it('guarda cada tool_use con su entrada y la cierra con su tool_result (ok/error)', async () => {
    const t = setup((i) =>
      i.kind === 'step' && i.order === 1
        ? { text: rep(), tools: ['knowledge_context', 'knowledge_neighbors'], results: [{ id: 'tu0', text: '3 datos' }, { id: 'tu1', isError: true, text: 'no existe' }] }
        : ok(i),
    );
    await t.approvedPlan();
    await t.run();
    const step1 = t.steps.find((s) => s.order === 1)!;
    const rows = t.actions.filter((a) => a.stepId === step1.id);
    expect(rows.map((a) => [a.tool, a.input, a.ok, a.result])).toEqual([
      ['knowledge_context', '{"q":"knowledge_context"}', true, '3 datos'],
      ['knowledge_neighbors', '{"q":"knowledge_neighbors"}', false, 'no existe'],
    ]);
    expect(rows.every((a) => a.finishedAt instanceof Date)).toBe(true);
    expect(t.seen.some((e) => e.type === 'step.action' && e.stepOrder === 1 && e.action === 'knowledge_context')).toBe(true);
  });

  it('una caída de la BD al registrar no rompe el paso', async () => {
    const t = setup((i) => (i.kind === 'step' ? { text: rep(), tools: ['knowledge_context'] } : ok(i)));
    t.prisma.agentPlanStepAction.create.mockRejectedValue(new Error('down'));
    await t.approvedPlan();
    await t.run();
    expect(stepStatuses(t)[0]).toBe('DONE');
  });
});
