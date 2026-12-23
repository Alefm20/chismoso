import { Injectable, Logger } from '@nestjs/common';
import { AuditService } from '../../../core/audit/audit.service.js';
import type { AgentPlan, Prisma } from '../../../generated/prisma/client.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import type { Who } from '../../../core/context/identity.js';
import type { TenantTx } from '../../../core/prisma/prisma.service.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { PLAN_SESSION_PREFIX } from '../../assistant/proposals/agent-session.js';
import { toolDef, type ToolDef } from '../../assistant/tools/tool-catalog.js';
import type { ToolingOverride } from '../../assistant/runtime/claude-args.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';
import { ClaudeRunner } from '../claude-runner.js';
import { PlanEventsService, type PlanEvent } from '../plans/plan-events.service.js';
import { PlanProcesses } from '../plans/plan-processes.js';
import type { SubagentType } from '../subagents/subagent-types.js';
import { subagentType } from '../subagents/subagent-types.js';
import { coordinatorPrompt, COORDINATOR_SYSTEM, stepSystemPrompt, stepUserPrompt } from './plan-prompts.js';
import { createOutOfScopeProposals } from './plan-proposals.js';
import { parseCoordinatorDecision, parseStepReport, type CoordinatorDecision } from './plan-report.js';

export const MAX_RUNNING_STEPS = 2;
export const MAX_RECOVERIES = 3;
/** Clave fija del advisory lock que serializa contar y reservar pasos. */
export const PLAN_TICK_LOCK_KEY = 7_314_201;
const COORDINATOR_MAX_TURNS = 3;
/** Como mucho una escritura de la acción actual por paso y por este intervalo. */
export const ACTION_THROTTLE_MS = 1000;
/** Tope de filas del registro de acciones por paso (las siguientes no se guardan). */
export const MAX_LOGGED_ACTIONS = 200;
const LOG_TEXT_MAX = 300;
const TERMINAL = ['DONE', 'DONE_WITH_CONCERNS', 'NEEDS_CONTEXT', 'BLOCKED', 'FAILED', 'SKIPPED', 'CANCELLED'];
const OK = ['DONE', 'DONE_WITH_CONCERNS'];
const LIVE_PLAN = ['APPROVED', 'RUNNING'] as const;
const include = { steps: { orderBy: { order: 'asc' as const } } };

type Budget = { maxClaudeCalls: number; maxTurnsPerStep: number; maxMinutes: number };
type Settings = Awaited<ReturnType<SystemSettingsService['get']>>;
type Step = {
  id: string; tenantId: string; planId: string; order: number; wave: number; subagentType: string; title: string; instructions: string;
  tools: string[]; skills: string[]; dependsOn: number[]; status: string; report: unknown; error: string | null;
};
type Plan = AgentPlan & { steps: Step[] };
type PlanRef = { id: string; tenantId: string; userId: string | null };
/** Por quién actúa el plan: quien lo aprobó; antes de aprobarse, quien lo pidió. */
const whoOf = (p: PlanRef & { approvedBy?: string | null }): Who => ({ tenantId: p.tenantId, userId: p.approvedBy ?? p.userId });
type Block = { key: string; text: string; own: boolean };
type Outcome = 'OK' | 'INVALID' | 'SKIPPED_BUDGET' | 'ABORTED';

const meta = (s: { report: unknown }) => {
  const r = (s.report ?? {}) as { retries?: number; recoveries?: number; toolUsage?: Record<string, number> };
  return { retries: Number(r.retries ?? 0), recoveries: Number(r.recoveries ?? 0), toolUsage: r.toolUsage ?? {} };
};
const summaryOf = (s: Step) => String((s.report as { summary?: string } | null)?.summary ?? '');
const isCoordinated = (s: Step) => (s.report as { waveCoordinated?: boolean } | null)?.waveCoordinated === true;
const startOfDayUtc = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

// Lo aprobado (step.tools/step.skills) intersecado con lo que el tipo permite hoy: nunca se añade nada.
export function approvedTooling(type: SubagentType, step: { tools: string[]; skills: string[] }): ToolingOverride {
  const tools = step.tools.filter((id) => type.tools.includes(id)).map((id) => toolDef(id)).filter((t): t is ToolDef => Boolean(t));
  return { tools, web: type.web, skills: type.skills.filter((s) => step.skills.includes(s)) };
}

// Orquestador de planes de subagentes: lanza los pasos por olas con un máximo de
// concurrencia, bajo los presupuestos del plan y diarios, y un coordinador entre olas.
@Injectable()
export class PlanOrchestrator {
  private readonly logger = new Logger(PlanOrchestrator.name);
  private readonly inFlight = new Set<Promise<void>>();
  private readonly active = new Map<string, number>();
  private readonly coordinating = new Set<string>();
  private readonly chains = new Map<string, Promise<void>>();
  /** Llamadas por tool de todo el plan (se rehidrata desde report.toolUsage de los pasos). */
  private readonly usage = new Map<string, Record<string, number>>();

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
    private readonly claude: ClaudeRunner,
    private readonly events: PlanEventsService,
    private readonly processes: PlanProcesses,
  ) {}

  private readonly lastAction = new Map<string, number>();
  private readonly loggedActions = new Map<string, number>();
  private readonly pendingLog = new Map<string, Promise<unknown>>();

  // Registro de acciones (sección «Registro» del chat): una fila por tool_use, cerrada por su tool_result.
  // Las escrituras de un paso van en cadena (el resultado nunca adelanta a su uso) y no bloquean al subagente.
  private logToolUse(plan: PlanRef, step: Step, tool: string, use?: { id: string; summary: string }) {
    if (!use?.id) return;
    const stepId = step.id;
    const n = (this.loggedActions.get(stepId) ?? 0) + 1;
    this.loggedActions.set(stepId, n);
    if (n > MAX_LOGGED_ACTIONS) return;
    this.chainLog(stepId, () =>
      this.db.run(plan.tenantId, (tx) =>
        tx.agentPlanStepAction.create({ data: { stepId, toolUseId: use.id, tool: tool.slice(0, 120), input: use.summary?.slice(0, LOG_TEXT_MAX) || null } }),
      ),
    );
    this.emit(plan, { stepOrder: step.order, type: 'step.action', status: 'RUNNING', action: tool.slice(0, 120) });
  }

  private logToolResult(plan: PlanRef, step: Step, r: { id: string; isError: boolean; summary: string }) {
    const stepId = step.id;
    if ((this.loggedActions.get(stepId) ?? 0) <= MAX_LOGGED_ACTIONS) this.chainLog(stepId, () =>
      this.db.run(plan.tenantId, (tx) =>
        tx.agentPlanStepAction.updateMany({ where: { stepId, toolUseId: r.id }, data: { ok: !r.isError, result: r.summary?.slice(0, LOG_TEXT_MAX) || null, finishedAt: new Date() } }),
      ),
    );
    this.emit(plan, { stepOrder: step.order, type: 'step.action', status: 'RUNNING', action: null });
  }

  private chainLog(stepId: string, write: () => Promise<unknown>) {
    const next = (this.pendingLog.get(stepId) ?? Promise.resolve())
      .then(write)
      .catch((err: Error) => this.logger.warn(`registro del paso ${stepId}: ${err.message}`));
    this.pendingLog.set(stepId, next);
  }

  private async flushLog(stepId: string) {
    await this.pendingLog.get(stepId);
    this.pendingLog.delete(stepId);
    this.loggedActions.delete(stepId);
  }
  private readonly pendingAction = new Map<string, Promise<unknown>>();

  // Acción en vivo para la web (otro proceso la lee de la BD). Con throttle y sin bloquear al subagente.
  private recordAction(tenantId: string, stepId: string, tool: string) {
    const now = Date.now();
    if (now - (this.lastAction.get(stepId) ?? 0) < ACTION_THROTTLE_MS) return;
    this.lastAction.set(stepId, now);
    const write = this.db
      .run(tenantId, (tx) => tx.agentPlanStep.updateMany({ where: { id: stepId, status: 'RUNNING' }, data: { currentAction: tool.slice(0, 120), currentActionAt: new Date(now) } }))
      .catch((err: Error) => this.logger.warn(`acción del paso ${stepId}: ${err.message}`));
    this.pendingAction.set(stepId, write);
  }

  // Al acabar el paso: espera la última escritura (que no llegue tarde) y limpia. Nunca lanza.
  private async clearAction(tenantId: string, stepId: string) {
    await this.pendingAction.get(stepId);
    this.pendingAction.delete(stepId);
    this.lastAction.delete(stepId);
    await this.db
      .run(tenantId, (tx) => tx.agentPlanStep.updateMany({ where: { id: stepId }, data: { currentAction: null, currentActionAt: null } }))
      .catch((err: Error) => this.logger.warn(`limpiar acción del paso ${stepId}: ${err.message}`));
  }

  /** Espera a que acaben los pasos lanzados (tests y apagado). */
  async idle() {
    while (this.inFlight.size) await Promise.allSettled(this.inFlight);
  }

  // Pasos RUNNING sin proceso vivo en este worker (caída): vuelven a PENDING; a la 3.ª, FAILED.
  async recover() {
    await this.eachTenant((tenantId) => this.recoverTenant(tenantId));
  }

  /** El fallo de una empresa no detiene a las demás. */
  private async eachTenant(fn: (tenantId: string) => Promise<void>) {
    for (const tenantId of await this.db.activeTenantIds()) {
      try {
        await fn(tenantId);
      } catch (err) {
        this.logger.error(`planes de la empresa ${tenantId}: ${(err as Error).message}`);
      }
    }
  }

  private async recoverTenant(tenantId: string) {
    const live = new Set(this.processes.stepIds());
    const rows = await this.db.run(tenantId, (tx) =>
      tx.agentPlanStep.findMany({ where: { status: 'RUNNING' }, include: { plan: { select: { id: true, tenantId: true, userId: true } } } }),
    );
    for (const s of rows.filter((r) => !live.has(r.id))) {
      const m = meta(s);
      const recoveries = m.recoveries + 1;
      const report = { ...((s.report ?? {}) as object), retries: m.retries, recoveries } as Prisma.InputJsonValue;
      const nextStatus = recoveries >= MAX_RECOVERIES ? 'FAILED' : 'PENDING';
      const data: Prisma.AgentPlanStepUpdateManyMutationInput =
        nextStatus === 'FAILED'
          ? { status: 'FAILED', error: `paso huérfano recuperado ${recoveries} veces`, report, finishedAt: new Date() }
          : { status: 'PENDING', startedAt: null, report };
      const res = await this.updateStep(tenantId, { id: s.id, status: 'RUNNING' }, data);
      if (res.count) {
        this.logger.warn(`paso ${s.id} huérfano → ${nextStatus} (recuperación ${recoveries})`);
        this.emit(s.plan, { stepOrder: s.order, type: 'step.status', status: nextStatus });
      }
    }
  }

  async tick() {
    const ready: { plan: Plan; settings: Settings }[] = [];
    await this.eachTenant(async (tenantId) => void ready.push(...(await this.prepare(tenantId))));
    // El más antiguo primero, sea de la empresa que sea: el tope de pasos a la vez es de todas.
    ready.sort((a, b) => a.plan.createdAt.getTime() - b.plan.createdAt.getTime());
    for (const { plan, settings } of ready) {
      try {
        if (!(await this.launch(plan, settings))) break;
      } catch (err) {
        this.logger.error(`plan ${plan.id}: ${(err as Error).message}`);
      }
    }
  }

  // Fase 1 (sin lock), por empresa: cancelados, caducados, cierres, olas por coordinar y pasos
  // sin salida. Devuelve los planes que pueden arrancar algún paso.
  private async prepare(tenantId: string): Promise<{ plan: Plan; settings: Settings }[]> {
    await this.abortCancelled(tenantId);
    await this.expireProposed(tenantId);
    const settings = await this.settings.get(tenantId);
    if (settings.killSwitch) {
      // Parada de emergencia de la empresa: se matan sus claude en curso; sus pasos vuelven a PENDING.
      this.processes.abortTenant(tenantId, 'kill_switch');
      return [];
    }
    if (!this.claude.enabled) return [];
    const plans: Plan[] = await this.db.run(tenantId, (tx) =>
      tx.agentPlan.findMany({ where: { status: { in: [...LIVE_PLAN] } }, include, orderBy: { createdAt: 'asc' } }),
    );
    const ready: { plan: Plan; settings: Settings }[] = [];
    for (const plan of plans) {
      if (this.coordinating.has(plan.id)) continue;
      await this.settleSkips(plan);
      const idle = !(this.active.get(plan.id) ?? 0);
      const wave = uncoordinatedWave(plan);
      if (idle && wave !== undefined) {
        this.background(plan.id, () => this.serial(plan.id, () => this.afterStep(plan, wave)));
        continue;
      }
      if (idle && plan.steps.every((s) => TERMINAL.includes(s.status))) {
        await this.finalize(plan);
        continue;
      }
      ready.push({ plan, settings });
    }
    return ready;
  }

  /** Fase 2: reserva y lanza los pasos posibles de un plan. false = ya no caben más pasos. */
  private async launch(plan: Plan, settings: Settings): Promise<boolean> {
    const { started, block, full } = await this.reserve(plan, settings);
    if (started.length && plan.status === 'APPROVED') {
      await this.record(plan, 'agent_plan.started', { status: 'RUNNING' });
      this.emit(plan, { type: 'plan.status', status: 'RUNNING' });
    }
    if (started.length) {
      plan.status = 'RUNNING';
      plan.startedAt ??= new Date();
      plan.claudeCalls += started.length;
    }
    for (const step of started) step.status = 'RUNNING';
    for (const step of started) {
      this.emit(plan, { stepOrder: step.order, type: 'step.status', status: 'RUNNING' });
      this.start(plan, step);
    }
    if (block) {
      const busy = plan.steps.some((s) => s.status === 'RUNNING') || (this.active.get(plan.id) ?? 0) > 0;
      if (!block.own) await this.notifyBudget(plan, block);
      else if (!busy) await this.exhaust(plan, block);
    }
    return !full;
  }

  // Contar y reservar bajo advisory lock (un solo orquestador a la vez). El tope de pasos es de
  // todas las empresas, así que se cuenta en cada una; `plan` no cambia hasta que se confirma.
  private async reserve(plan: Plan, settings: Settings): Promise<{ started: Step[]; block: Block | null; full: boolean }> {
    const tenantIds = await this.db.activeTenantIds();
    return this.db.runAcross(async (tx, use) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PLAN_TICK_LOCK_KEY}::bigint)`; // void: $queryRaw no lo deserializa
      let running = 0;
      for (const tenantId of tenantIds) {
        await use(tenantId);
        running += await tx.agentPlanStep.count({ where: { status: 'RUNNING' } });
      }
      await use(plan.tenantId);
      const started: Step[] = [];
      const now = { claudeCalls: plan.claudeCalls, startedAt: plan.startedAt };
      const day = { calls: -1, tokens: 0 };
      for (const step of plan.steps) {
        if (running >= MAX_RUNNING_STEPS) return { started, block: null, full: true };
        if (!this.eligible(plan, step)) continue;
        const block = await this.budgetBlock(tx, { ...plan, ...now }, settings, day);
        if (block) return { started, block, full: false };
        const guard = await tx.agentPlan.updateMany({ where: { id: plan.id, status: { in: [...LIVE_PLAN] } }, data: { claudeCalls: { increment: 1 } } });
        if (guard.count === 0) break; // cancelado entre la lectura y la reserva
        const claim = await tx.agentPlanStep.updateMany({ where: { id: step.id, status: 'PENDING' }, data: { status: 'RUNNING', startedAt: new Date(), error: null, currentAction: null, currentActionAt: null, claudeCalls: { increment: 1 } } });
        if (claim.count === 0) {
          await tx.agentPlan.updateMany({ where: { id: plan.id }, data: { claudeCalls: { decrement: 1 } } });
          continue;
        }
        if (!started.length) {
          if (plan.status === 'APPROVED') await tx.agentPlan.updateMany({ where: { id: plan.id, status: 'APPROVED' }, data: { status: 'RUNNING', startedAt: new Date() } });
          else if (!plan.startedAt) await tx.agentPlan.updateMany({ where: { id: plan.id, startedAt: null }, data: { startedAt: new Date() } });
        }
        now.startedAt ??= new Date();
        now.claudeCalls++;
        day.calls++;
        running++;
        started.push(step);
      }
      return { started, block: null, full: false };
    });
  }

  private async exhaust(plan: Plan, block: Block) {
    await this.notifyBudget(plan, block);
    await this.updateStep(plan.tenantId, { planId: plan.id, status: { in: ['PENDING', 'QUEUED'] } }, { status: 'SKIPPED', error: 'presupuesto del plan agotado', finishedAt: new Date() });
    plan.steps.forEach((s) => (s.status === 'PENDING' ? (s.status = 'SKIPPED') : undefined));
    await this.finalize(plan, { summary: `Presupuesto del plan agotado: ${block.text}`, forceStatus: 'FAILED' });
  }

  private updateStep(tenantId: string, where: Prisma.AgentPlanStepWhereInput, data: Prisma.AgentPlanStepUpdateManyMutationInput) {
    return this.db.run(tenantId, (tx) => tx.agentPlanStep.updateMany({ where, data }));
  }

  private emit(plan: PlanRef, event: Omit<PlanEvent, 'planId' | 'tenantId' | 'userId'>) {
    this.events.emit({ tenantId: plan.tenantId, userId: plan.userId, planId: plan.id, ...event });
  }

  // --- caducidad ---

  private async expireProposed(tenantId: string) {
    const rows = await this.db.run(tenantId, (tx) =>
      tx.agentPlan.findMany({ where: { status: 'PROPOSED', expiresAt: { lt: new Date() } }, select: { id: true, tenantId: true, userId: true, sessionId: true } }),
    );
    for (const plan of rows) {
      const res = await this.db.run(tenantId, (tx) => tx.agentPlan.updateMany({ where: { id: plan.id, status: 'PROPOSED' }, data: { status: 'EXPIRED' } }));
      if (!res.count) continue;
      await this.record(plan, 'agent_plan.expired', { status: 'EXPIRED' }, 'SYSTEM');
      this.emit(plan, { type: 'plan.status', status: 'EXPIRED' });
    }
  }

  // --- elegibilidad y presupuestos ---

  // Un paso arranca si sus dependencias están OK y toda ola anterior terminó Y el coordinador ya decidió sobre ella (guardado en BD).
  private eligible(plan: Plan, step: Step) {
    if (step.status !== 'PENDING') return false;
    const byOrder = new Map(plan.steps.map((s) => [s.order, s]));
    if (!step.dependsOn.every((d) => OK.includes(byOrder.get(d)?.status ?? ''))) return false;
    return plan.steps.filter((s) => s.wave < step.wave).every((s) => TERMINAL.includes(s.status) && isCoordinated(s));
  }

  // Un paso cuya dependencia terminó sin éxito no se ejecutará nunca: SKIPPED.
  private async settleSkips(plan: Plan) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const s of plan.steps) {
        if (s.status !== 'PENDING') continue;
        const dead = s.dependsOn.find((d) => {
          const st = plan.steps.find((x) => x.order === d)?.status ?? '';
          return TERMINAL.includes(st) && !OK.includes(st);
        });
        if (dead === undefined) continue;
        s.status = 'SKIPPED';
        changed = true;
        await this.updateStep(plan.tenantId, { id: s.id, status: 'PENDING' }, { status: 'SKIPPED', error: `la dependencia ${dead} no se completó`, finishedAt: new Date() });
        this.emit(plan, { stepOrder: s.order, type: 'step.status', status: 'SKIPPED' });
      }
    }
  }

  private async budgetBlock(db: TenantTx, plan: Plan, settings: Settings, day: { calls: number; tokens: number }): Promise<Block | null> {
    const budget = plan.budget as Budget;
    if (plan.claudeCalls >= budget.maxClaudeCalls) return { key: 'plan-calls', own: true, text: `el plan agotó sus ${budget.maxClaudeCalls} llamadas a Claude` };
    if (plan.startedAt && Date.now() - plan.startedAt.getTime() >= budget.maxMinutes * 60_000) return { key: 'plan-time', own: true, text: `el plan superó sus ${budget.maxMinutes} minutos` };
    if (day.calls < 0) {
      const since = startOfDayUtc(new Date());
      const runs = await db.agentRun.aggregate({ where: { createdAt: { gte: since } }, _sum: { claudeCalls: true, tokensUsed: true } });
      // Planes con actividad hoy (no solo los que empezaron hoy).
      const plans = await db.agentPlan.aggregate({ where: { updatedAt: { gte: since } }, _sum: { claudeCalls: true, tokensUsed: true } });
      day.calls = (runs._sum.claudeCalls ?? 0) + (plans._sum.claudeCalls ?? 0);
      day.tokens = (runs._sum.tokensUsed ?? 0) + (plans._sum.tokensUsed ?? 0);
    }
    if (day.calls >= settings.budgets.claudeRunsPerDay || day.tokens >= settings.budgets.tokensPerDay) {
      return { key: `day-${new Date().toISOString().slice(0, 10)}`, own: false, text: `presupuesto diario del agente agotado (${day.calls}/${settings.budgets.claudeRunsPerDay} ejecuciones)` };
    }
    return null;
  }

  private async notifyBudget(plan: Plan, b: Block) {
    await this.notifications.notify(whoOf(plan), {
      kind: 'BUDGET_EXHAUSTED',
      severity: 'WARNING',
      title: b.own ? `Plan detenido: ${plan.title}` : `Plan en espera: ${plan.title}`,
      body: b.own ? `${b.text}. Los pasos pendientes se omiten.` : `${b.text}. Los pasos pendientes esperan; el plan no ha fallado.`,
      entityType: 'AgentPlan',
      entityId: plan.id,
      dedupeKey: `plan-budget:${plan.id}:${b.key}`,
    });
  }

  // --- ejecución ---

  private start(plan: Plan, step: Step) {
    this.background(plan.id, () => this.execute(plan, step));
  }

  private background(planId: string, fn: () => Promise<void>) {
    this.active.set(planId, (this.active.get(planId) ?? 0) + 1);
    const p: Promise<void> = fn()
      .catch((err) => this.logger.error(`plan ${planId}: ${(err as Error).message}`))
      .finally(() => {
        this.active.set(planId, (this.active.get(planId) ?? 1) - 1);
        this.inFlight.delete(p);
      });
    this.inFlight.add(p);
  }

  // Cualquier excepción deja el paso en FAILED, nunca RUNNING para siempre.
  private async execute(plan: Plan, step: Step) {
    try {
      await this.runStep(plan, step);
    } catch (err) {
      this.logger.error(`paso ${step.order} del plan ${plan.id}: ${(err as Error).message}`);
      this.processes.release(step.id);
      const res = await this.updateStep(
        plan.tenantId,
        { id: step.id, status: 'RUNNING' },
        { status: 'FAILED', error: `error interno: ${(err as Error).message}`.slice(0, 1000), report: meta(step) as Prisma.InputJsonValue, finishedAt: new Date() },
      );
      if (res.count) {
        this.emit(plan, { stepOrder: step.order, type: 'step.status', status: 'FAILED' });
        await this.serial(plan.id, () => this.afterStep(plan, step.wave));
      }
    }
  }

  private async runStep(plan: Plan, step: Step) {
    const type = subagentType(step.subagentType);
    if (!type) throw new Error(`subagente desconocido: ${step.subagentType}`);
    const budget = plan.budget as Budget;
    const controller = new AbortController();
    this.processes.register(plan.tenantId, plan.id, step.id, controller);
    const previous = plan.steps.filter((s) => step.dependsOn.includes(s.order)).map((s) => ({ order: s.order, title: s.title, summary: summaryOf(s) }));
    // Topes por tool aplicados aquí: se cuentan los tool_use del stream (todo el plan) y, al pasarse, se mata el proceso.
    // Lo que no está aprobado en el tooling ya lo impide --allowedTools.
    const planUsage = this.planUsage(plan);
    const local: Record<string, number> = {};
    const limits = plan.limits as Record<string, number>;
    let result;
    try {
      result = await this.claude.run({
        // Quien aprobó el plan, y nadie más. Cada paso lleva su propio token.
        actor: { tenantId: plan.tenantId, userId: plan.approvedBy, sessionId: `${PLAN_SESSION_PREFIX}${plan.id}`, scope: plan.scope, runId: step.id },
        systemPrompt: stepSystemPrompt({ planTitle: plan.title, scope: plan.scope, type, order: step.order, title: step.title, instructions: step.instructions, limits }),
        prompt: stepUserPrompt(step.order, step.title, previous),
        tooling: approvedTooling(type, step),
        replaceSystemPrompt: true,
        maxTurns: Math.min(type.maxTurns, budget.maxTurnsPerStep),
        signal: controller.signal,
        onToolUse: (name, use) => {
          this.recordAction(plan.tenantId, step.id, name);
          this.logToolUse(plan, step, name, use);
          planUsage[name] = (planUsage[name] ?? 0) + 1;
          local[name] = (local[name] ?? 0) + 1;
          const cap = limits[name];
          if (cap !== undefined && planUsage[name] > cap) return `tool_limit:${name}`;
        },
        onToolResult: (r) => this.logToolResult(plan, step, r),
      });
    } finally {
      this.processes.release(step.id);
      await this.clearAction(plan.tenantId, step.id);
      await this.flushLog(step.id);
    }
    // Los tokens se suman siempre, también si el paso se canceló.
    const tokens = result.usage ? result.usage.inputTokens + result.usage.outputTokens : 0;
    if (tokens) {
      await this.db.run(plan.tenantId, async (tx) => {
        await tx.agentPlanStep.updateMany({ where: { id: step.id }, data: { tokensUsed: { increment: tokens } } });
        await tx.agentPlan.update({ where: { id: plan.id }, data: { tokensUsed: { increment: tokens } } });
      });
    }
    const m = meta(step);
    const toolUsage = { ...m.toolUsage };
    for (const [k, n] of Object.entries(local)) toolUsage[k] = (toolUsage[k] ?? 0) + n;
    const base = { retries: m.retries, recoveries: m.recoveries, toolUsage };
    if (result.error === 'cancelled') {
      if (controller.signal.reason === 'kill_switch') {
        // Parada de emergencia: el paso no falla, se reanuda al desactivarla.
        const res = await this.updateStep(plan.tenantId, { id: step.id, status: 'RUNNING' }, { status: 'PENDING', startedAt: null, report: base as Prisma.InputJsonValue });
        if (res.count) this.emit(plan, { stepOrder: step.order, type: 'step.status', status: 'PENDING' });
      }
      return;
    }
    const limitTool = result.error?.startsWith('tool_limit:') ? result.error.slice('tool_limit:'.length) : undefined;
    const parsed = !result.error || limitTool ? parseStepReport(result.text) : null;
    const failure = limitTool ? (parsed?.ok ? undefined : `tope de ${limitTool} superado`) : (result.error ?? (parsed && !parsed.ok ? parsed.error : undefined));
    let finalStatus: string = failure || !parsed?.ok ? 'FAILED' : parsed.report.status;
    if (limitTool && !failure && finalStatus === 'DONE') finalStatus = 'DONE_WITH_CONCERNS';
    let data: Prisma.AgentPlanStepUpdateManyMutationInput;
    if (failure || !parsed?.ok) {
      data = { status: 'FAILED', error: (failure ?? 'informe inválido').slice(0, 1000), report: base as Prisma.InputJsonValue, finishedAt: new Date() };
    } else {
      const report = limitTool ? { ...parsed.report, findings: [...parsed.report.findings, `tope de ${limitTool} superado: el paso se detuvo`] } : parsed.report;
      data = { status: finalStatus as never, report: { ...base, ...report } as Prisma.InputJsonValue, finishedAt: new Date() };
    }
    // Si la persona canceló mientras corría, no se pisa el estado.
    const saved = await this.updateStep(plan.tenantId, { id: step.id, status: 'RUNNING' }, data);
    if (saved.count === 0) return;
    this.emit(plan, { stepOrder: step.order, type: 'step.status', status: finalStatus });
    if (parsed?.ok && parsed.report.outOfScope.length) {
      await createOutOfScopeProposals({ db: this.db, audit: this.audit, log: (m2) => this.logger.warn(m2) }, whoOf(plan), plan.id, step.order, parsed.report.outOfScope);
    }
    await this.serial(plan.id, () => this.afterStep(plan, step.wave));
  }

  private planUsage(plan: Plan) {
    let u = this.usage.get(plan.id);
    if (!u) {
      u = {};
      for (const s of plan.steps) for (const [k, n] of Object.entries(meta(s).toolUsage)) u[k] = (u[k] ?? 0) + n;
      this.usage.set(plan.id, u);
    }
    return u;
  }

  // --- coordinación entre olas ---

  private serial(planId: string, fn: () => Promise<void>) {
    const next = (this.chains.get(planId) ?? Promise.resolve()).catch(() => undefined).then(fn);
    this.chains.set(planId, next);
    return next;
  }

  private async afterStep(ref: PlanRef, wave: number) {
    const planId = ref.id;
    const plan = await this.reload(ref);
    if (!plan || !(LIVE_PLAN as readonly string[]).includes(plan.status)) return;
    // Con la parada de emergencia no se llama a Claude: la ola se coordinará al desactivarla (el tick la recoge).
    if ((await this.settings.get(plan.tenantId)).killSwitch) return;
    const inWave = plan.steps.filter((s) => s.wave === wave);
    if (!inWave.every((s) => TERMINAL.includes(s.status)) || inWave.every(isCoordinated)) return;
    this.coordinating.add(planId);
    try {
      const last = plan.steps.every((s) => s.wave <= wave);
      const { decision, outcome } = await this.coordinate(plan, wave, inWave, last);
      if (outcome === 'ABORTED') return;
      this.emit(plan, { type: 'wave.coordinated', status: outcome === 'OK' ? (decision?.decision ?? 'CONTINUE') : outcome });
      if (outcome !== 'OK') await this.record(plan, 'agent_plan.coordinator', { wave, outcome }, 'AGENT');
      if (decision?.decision === 'STOP') {
        await this.updateStep(plan.tenantId, { planId, status: { in: ['PENDING', 'QUEUED'] } }, { status: 'SKIPPED', error: 'plan detenido por el coordinador', finishedAt: new Date() });
        await this.finalize((await this.reload(plan))!, { summary: `Detenido por el coordinador: ${decision.reason || decision.summary || 'sin motivo'}`, stopped: true });
        return;
      }
      if (decision?.decision === 'RETRY_STEP') {
        const target = inWave.find((s) => s.order === decision.stepOrder);
        if (target && meta(target).retries < 1 && !['CANCELLED', 'SKIPPED'].includes(target.status)) {
          const res = await this.updateStep(plan.tenantId, { id: target.id, status: target.status as never }, { status: 'PENDING', error: null, finishedAt: null, report: { ...meta(target), retries: meta(target).retries + 1 } });
          if (res.count) {
            this.emit(plan, { stepOrder: target.order, type: 'step.status', status: 'PENDING' });
            return;
          }
        }
      }
      await this.markCoordinated(inWave);
      const fresh = (await this.reload(plan))!;
      await this.settleSkips(fresh);
      if (fresh.steps.every((s) => TERMINAL.includes(s.status))) await this.finalize(fresh, { summary: decision?.summary ?? decision?.reason });
    } finally {
      this.coordinating.delete(planId);
    }
  }

  // La decisión del coordinador queda en BD (report.waveCoordinated): la ola siguiente no arranca sin ella.
  private async markCoordinated(steps: Step[]) {
    for (const s of steps) await this.updateStep(s.tenantId, { id: s.id }, { report: { ...((s.report ?? {}) as object), waveCoordinated: true } });
  }

  private async coordinate(plan: Plan, wave: number, inWave: Step[], last: boolean): Promise<{ decision: CoordinatorDecision | null; outcome: Outcome }> {
    const settings = await this.settings.get(plan.tenantId);
    const blocked = await this.db.run(plan.tenantId, (tx) => this.budgetBlock(tx, plan, settings, { calls: -1, tokens: 0 }));
    if (blocked) {
      await this.notifyBudget(plan, blocked);
      return { decision: null, outcome: 'SKIPPED_BUDGET' };
    }
    await this.db.run(plan.tenantId, (tx) => tx.agentPlan.update({ where: { id: plan.id }, data: { claudeCalls: { increment: 1 } } }));
    const controller = new AbortController();
    this.processes.registerCoordinator(plan.tenantId, plan.id, controller);
    let res;
    try {
      res = await this.claude.run({
      actor: null,
      systemPrompt: COORDINATOR_SYSTEM,
      prompt: coordinatorPrompt(plan.title, wave, inWave.map((s) => ({ order: s.order, title: s.title, status: s.status, summary: summaryOf(s), retries: meta(s).retries, error: s.error })), last),
      tooling: { tools: [], web: false, skills: [] },
      replaceSystemPrompt: true,
      maxTurns: COORDINATOR_MAX_TURNS,
      signal: controller.signal,
    });
    } finally {
      this.processes.releaseCoordinator(plan.id);
    }
    const tokens = res.usage ? res.usage.inputTokens + res.usage.outputTokens : 0;
    await this.db.run(plan.tenantId, (tx) => tx.agentPlan.update({ where: { id: plan.id }, data: { tokensUsed: { increment: tokens } } }));
    if (res.error === 'cancelled') return { decision: null, outcome: 'ABORTED' };
    const decision = res.error ? null : parseCoordinatorDecision(res.text);
    return { decision, outcome: decision ? 'OK' : 'INVALID' };
  }

  private reload(plan: PlanRef): Promise<Plan | null> {
    return this.db.run(plan.tenantId, (tx) => tx.agentPlan.findUnique({ where: { id: plan.id }, include }));
  }

  private async finalize(plan: Plan, opts: { summary?: string; stopped?: boolean; forceStatus?: 'FAILED' } = {}) {
    const failed = plan.steps.filter((s) => s.status === 'FAILED');
    const attention = plan.steps.filter((s) => ['NEEDS_CONTEXT', 'BLOCKED'].includes(s.status));
    const status = opts.forceStatus ?? (opts.stopped ? 'DONE' : attention.length ? 'NEEDS_ATTENTION' : failed.length ? 'FAILED' : 'DONE');
    const done = plan.steps.filter((s) => OK.includes(s.status)).length;
    const missing = attention.map((s) => `paso ${s.order} (${s.status}): ${summaryOf(s) || 'sin detalle'}`).join('; ');
    const text =
      status === 'NEEDS_ATTENTION'
        ? `Requiere atención: ${missing}${failed.length ? `. Fallaron: ${failed.map((s) => s.order).join(', ')}` : ''}.`.slice(0, 3000)
        : opts.summary || `${done}/${plan.steps.length} pasos completados${failed.length ? `; fallaron: ${failed.map((s) => s.order).join(', ')}` : ''}.`;
    const res = await this.db.run(plan.tenantId, (tx) => tx.agentPlan.updateMany({
      where: { id: plan.id, status: { in: [...LIVE_PLAN] } },
      data: { status, summary: text, error: status === 'FAILED' ? `pasos fallidos o presupuesto: ${failed.map((s) => `${s.order} (${s.error ?? 'sin detalle'})`).join('; ')}`.slice(0, 900) : null, finishedAt: new Date() },
    }));
    // El plan está cerrado: se liberan sus estructuras en memoria.
    this.chains.delete(plan.id);
    this.usage.delete(plan.id);
    if (res.count === 0) return;
    await this.record(plan, `agent_plan.${status === 'DONE' ? 'done' : status === 'FAILED' ? 'failed' : 'needs_attention'}`, { status });
    if (status === 'NEEDS_ATTENTION') {
      await this.notifications.notify(whoOf(plan), { kind: 'APPROVAL_PENDING', severity: 'WARNING', title: `Plan necesita tu atención: ${plan.title}`, body: text.slice(0, 500), entityType: 'AgentPlan', entityId: plan.id, dedupeKey: `plan-attention:${plan.id}` });
    }
    this.emit(plan, { type: 'plan.status', status });
  }

  // Un paso CANCELLED en BD (cancelado desde la API, otro proceso) aborta su claude.
  private async abortCancelled(tenantId: string) {
    const ids = this.processes.stepIds();
    if (!ids.length) return;
    const cancelled = await this.db.run(tenantId, (tx) => tx.agentPlanStep.findMany({ where: { id: { in: ids }, status: 'CANCELLED' }, select: { id: true } }));
    for (const s of cancelled) this.processes.abortStep(s.id);
  }

  // Con la conversación en la que se pidió el plan.
  private record(plan: PlanRef & { approvedBy?: string | null; sessionId?: string | null }, action: string, after: Prisma.InputJsonValue, actorType: 'AGENT' | 'SYSTEM' = 'AGENT') {
    return this.audit.record({ ...whoOf(plan), actorType, actorId: 'plan-orchestrator', sessionId: plan.sessionId, action, entityType: 'AgentPlan', entityId: plan.id, after });
  }
}

// Primera ola terminada cuyo coordinador aún no decidió (p. ej. tras una caída).
function uncoordinatedWave(plan: Plan): number | undefined {
  for (const wave of [...new Set(plan.steps.map((s) => s.wave))].sort((a, b) => a - b)) {
    const inWave = plan.steps.filter((s) => s.wave === wave);
    if (!inWave.every((s) => TERMINAL.includes(s.status))) return undefined;
    if (!inWave.every(isCoordinated)) return wave;
  }
  return undefined;
}
