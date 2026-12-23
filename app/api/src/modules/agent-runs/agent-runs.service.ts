import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { visibleGoals, type Viewer, type Who } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SystemSettingsService, type SystemSettingsView } from '../../core/system-settings/system-settings.service.js';
import { AccessService } from '../../core/auth/access.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { AgentGoal, AgentRun, Prisma } from '../../generated/prisma/client.js';
import { AGENT_SESSION_PREFIX } from '../assistant/proposals/agent-session.js';
import { createAgentProposals } from '../assistant/proposals/agent-proposals.js';
import { budgetOf, dayWindow, isDue, scheduleOf, whyNot } from '../goals/scheduled-agents.js';
import { autonomyTooling } from './autonomy-tooling.js';
import { buildSystemPrompt, buildUserPrompt, parseRunOutput, type Suggestion } from './agent-prompt.js';
import { ClaudeRunner } from './claude-runner.js';

// Pasos fijos de cada ejecución (REQ-055): el orden es la clave de reanudación.
export const STEPS = ['check', 'claude', 'progress'] as const;
export type StepKind = (typeof STEPS)[number];

const WINDOW_HOURS = 4; // DEC-090
const STALE_RUN_MS = 30 * 60 * 1000;

export function windowKey(now: Date): string {
  const h = Math.floor(now.getUTCHours() / WINDOW_HOURS) * WINDOW_HOURS;
  return `${now.toISOString().slice(0, 10)}T${String(h).padStart(2, '0')}`;
}

function startOfDayUtc(now: Date) {
  return new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** Una por día de Cuba si tiene horario; si no, una por ventana de cuatro horas. */
const windowOf = (goal: Pick<AgentGoal, 'kind' | 'schedule'>, now: Date) => (scheduleOf(goal) ? dayWindow(now) : windowKey(now));

/** No terminó porque no debía seguir: la pararon, está en pausa o se quedó sin permiso. */
class Cancelled extends Error {}

const PROPOSAL_TO_SUGGESTION: Record<string, NonNullable<Suggestion['status']>> = {
  PENDING: 'PENDING',
  CONFIRMED: 'ACCEPTED',
  REJECTED: 'DISMISSED',
  EXPIRED: 'EXPIRED',
  FAILED: 'FAILED',
};

type StepOutput = Record<string, unknown>;
// El objetivo dice por quién se trabaja: su persona responde por cada ejecución.
type GoalRun = AgentRun & { goal: Pick<AgentGoal, 'userId' | 'kind' | 'schedule'> };
const whoOf = (run: GoalRun): Who => ({ tenantId: run.tenantId, userId: run.goal.userId });
const withOwner = { goal: { select: { userId: true, kind: true, schedule: true } } } as const;

@Injectable()
export class AgentRunsService {
  /** Cada cuánto se mira, con Claude trabajando, si debe parar. */
  watchMs = 5000;
  private readonly logger = new Logger(AgentRunsService.name);

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
    private readonly access: AccessService,
    @Optional() private readonly claude?: ClaudeRunner,
  ) {}

  // ---------- Lectura (API) ----------

  async list(viewer: Viewer, goalId?: string) {
    return this.db.run(viewer.tenantId, (tx) =>
      tx.agentRun.findMany({
        where: { goal: visibleGoals(viewer), ...(goalId ? { goalId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { goal: { select: { id: true, title: true, kind: true } } },
      }),
    );
  }

  async get(viewer: Viewer, id: string) {
    return this.db.run(viewer.tenantId, async (tx) => {
      const run = await tx.agentRun.findFirst({
        where: { id, goal: visibleGoals(viewer) },
        include: { steps: { orderBy: { order: 'asc' } }, goal: true },
      });
      if (!run) throw new NotFoundException('ejecución no encontrada');
      const steps = [];
      for (const step of run.steps) steps.push(await this.withProposalStatus(tx, step));
      return { ...run, steps };
    });
  }

  // Una sola fuente de verdad: el estado de una sugerencia con propuesta es el de su ActionProposal
  // (PENDING→PENDING, CONFIRMED→ACCEPTED, REJECTED→DISMISSED, EXPIRED/FAILED tal cual).
  private async withProposalStatus<T extends { kind: string; output: unknown }>(tx: TenantTx, step: T): Promise<T> {
    const output = step.output as { suggestions?: Suggestion[] } | null;
    const linked = (output?.suggestions ?? []).map((s) => s.proposalId).filter((id): id is string => Boolean(id));
    if (step.kind !== 'claude' || !output?.suggestions || linked.length === 0) return step;
    const rows = await tx.actionProposal.findMany({ where: { id: { in: linked } }, select: { id: true, status: true } });
    const byId = new Map(rows.map((r) => [r.id, r.status]));
    const suggestions = output.suggestions.map((s) => {
      const status = s.proposalId ? PROPOSAL_TO_SUGGESTION[byId.get(s.proposalId) ?? ''] : undefined;
      return status ? { ...s, status } : s;
    });
    return { ...step, output: { ...output, suggestions } };
  }

  // DEC-090: la persona acepta o descarta una sugerencia; aceptarla no
  // ejecuta nada aquí (la web llama al endpoint real con su clave).
  async decideSuggestion(
    viewer: Viewer,
    runId: string,
    index: number,
    status: 'ACCEPTED' | 'DISMISSED',
    client: ClientName,
    // Solo en la API: ProposalsService decide las sugerencias que tienen propuesta.
    proposals?: { confirm(viewer: Viewer, id: string, client: ClientName): Promise<unknown>; reject(viewer: Viewer, id: string, client: ClientName): Promise<unknown> },
  ) {
    const event = { tenantId: viewer.tenantId, userId: viewer.userId, entityType: 'AgentRun', entityId: runId };
    if (client !== 'web') {
      await this.audit.record({ ...event, actorType: 'AGENT', actorId: client, action: 'agent_run.suggestion_denied' });
      throw new ForbiddenException('solo la persona, desde la web, decide las sugerencias');
    }
    const step = await this.db.run(viewer.tenantId, (tx) =>
      tx.agentRunStep.findFirst({ where: { runId, kind: 'claude', run: { goal: visibleGoals(viewer) } } }),
    );
    const output = (step?.output ?? null) as { suggestions?: Suggestion[] } | null;
    const suggestion = output?.suggestions?.[index];
    if (!step || !suggestion) throw new NotFoundException('sugerencia no encontrada');
    const decided = { actorType: 'PERSON' as const, actorId: viewer.userId ?? client, action: `agent_run.suggestion_${status.toLowerCase()}` };
    if (suggestion.proposalId) {
      // Aceptar = confirmar su propuesta y descartar = rechazarla, con todas sus reglas (solo web, parada,
      // caducidad, hash, un uso). Si la propuesta lo impide, el error sube y nada cambia. No se guarda un
      // estado propio: al leer el run se deriva de la propuesta.
      if (!proposals) throw new BadRequestException('esta sugerencia se decide desde su propuesta');
      const live = () =>
        this.db.run(viewer.tenantId, (tx) => this.withProposalStatus(tx, { kind: 'claude', output: { suggestions: [suggestion] } }));
      const [current] = (await live()).output.suggestions;
      if (current.status && current.status !== 'PENDING') throw new BadRequestException('la sugerencia ya está decidida');
      if (status === 'ACCEPTED') await proposals.confirm(viewer, suggestion.proposalId, client);
      else await proposals.reject(viewer, suggestion.proposalId, client);
      await this.audit.record({ ...event, ...decided, after: { index, type: suggestion.type, proposalId: suggestion.proposalId } });
      const [after] = (await live()).output.suggestions;
      return { ...suggestion, status: after.status ?? status };
    }
    if (suggestion.status && suggestion.status !== 'PENDING') throw new BadRequestException('la sugerencia ya está decidida');
    const suggestions = output!.suggestions!.map((s, i) => (i === index ? { ...s, status } : s));
    await this.db.run(viewer.tenantId, async (tx) => {
      await tx.agentRunStep.update({ where: { id: step.id }, data: { output: { ...output, suggestions } as Prisma.InputJsonValue } });
      await this.audit.record({ ...event, ...decided, after: { index, type: suggestion.type } }, tx);
    });
    return { ...suggestion, status };
  }

  // ---------- Worker ----------

  /**
   * Arranque del worker (rápido, sin Claude): las de esta ventana vuelven a
   * QUEUED para que el siguiente tick las reanude; las viejas → FAILED.
   */
  async recover(now = new Date()) {
    await this.eachTenant((tenantId) => this.recoverTenant(tenantId, now));
  }

  private async recoverTenant(tenantId: string, now: Date) {
    const open = await this.db.run(tenantId, (tx) =>
      tx.agentRun.findMany({ where: { status: { in: ['QUEUED', 'RUNNING'] } }, include: withOwner }),
    );
    for (const run of open) {
      if (run.window === windowOf(run.goal, now)) {
        await this.db.run(tenantId, (tx) => tx.agentRun.update({ where: { id: run.id }, data: { status: 'QUEUED' } }));
      } else {
        await this.fail(run, 'interrumpida por un reinicio del worker');
      }
    }
  }

  /** Un tick: por cada empresa, una ejecución por objetivo activo y ventana. */
  async tick(now = new Date()) {
    let started = 0;
    await this.eachTenant(async (tenantId) => void (started += await this.tickTenant(tenantId, now)));
    return { started };
  }

  /** El fallo de una empresa no detiene a las demás. */
  private async eachTenant(fn: (tenantId: string) => Promise<void>) {
    for (const tenantId of await this.db.activeTenantIds()) {
      try {
        await fn(tenantId);
      } catch (err) {
        this.logger.error(`objetivos de la empresa ${tenantId}: ${(err as Error).message}`);
      }
    }
  }

  private async tickTenant(tenantId: string, now: Date): Promise<number> {
    const settings = await this.settings.get(tenantId);
    if (settings.killSwitch) return 0;
    let started = 0;
    // Primero las reencoladas por recover() (REQ-055: retoman sin repetir).
    const queued = await this.db.run(tenantId, (tx) => tx.agentRun.findMany({ where: { status: { in: ['QUEUED'] }, window: { in: [windowKey(now), dayWindow(now)] } } }));
    for (const run of queued) await this.safely(run.id, () => this.execute(tenantId, run.id));
    const goals = await this.db.run(tenantId, (tx) => tx.agentGoal.findMany({ where: { status: 'ACTIVE' } }));
    for (const goal of goals) {
      const schedule = scheduleOf(goal);
      if (schedule && !isDue(schedule, now)) continue;
      const run = await this.claim(goal, windowOf(goal, now));
      if (!run) continue;
      started++;
      // Un objetivo que falla no impide procesar los demás en este tick.
      await this.safely(run.id, () => this.execute(tenantId, run.id));
    }
    // Ejecuciones colgadas (proceso vivo pero bloqueado) → FAILED.
    const stale = await this.db.run(tenantId, (tx) =>
      tx.agentRun.findMany({
        where: { status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) } },
        include: withOwner,
      }),
    );
    for (const run of stale) await this.fail(run, 'sin terminar tras 30 minutos');
    return started;
  }

  private async safely(runId: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (err) {
      this.logger.error(`agent run ${runId} (tick): ${(err as Error).message}`);
    }
  }

  // Idempotencia: @@unique([goalId, window]) + BackgroundTask.idempotencyKey.
  private async claim(goal: AgentGoal, window: string): Promise<AgentRun | null> {
    try {
      return await this.db.run(goal.tenantId, async (tx) => {
        const task = await tx.backgroundTask.create({
          data: { userId: goal.userId, type: 'agent_run', idempotencyKey: `goal:${goal.id}:${window}`, executor: 'CLAUDE_CODE' },
        });
        return tx.agentRun.create({ data: { goalId: goal.id, window, backgroundTaskId: task.id } });
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return null; // ya existe en esta ventana
      throw err;
    }
  }

  private async execute(tenantId: string, runId: string) {
    const now = new Date();
    const run = await this.db.run(tenantId, (tx) => tx.agentRun.findUnique({ where: { id: runId }, include: { goal: true, steps: true } }));
    if (!run || !['QUEUED', 'RUNNING'].includes(run.status)) return;
    await this.db.run(tenantId, async (tx) => {
      await tx.agentRun.update({ where: { id: run.id }, data: { status: 'RUNNING', startedAt: run.startedAt ?? now } });
      if (run.backgroundTaskId) {
        await tx.backgroundTask.update({
          where: { id: run.backgroundTaskId },
          data: { status: 'RUNNING', startedAt: now, attempts: { increment: 1 } },
        });
      }
    });
    const done = new Map(run.steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').map((s) => [s.order, s]));
    const outputs: Partial<Record<StepKind, StepOutput>> = {};
    for (const s of done.values()) outputs[STEPS[s.order]] = (s.output ?? {}) as StepOutput;

    try {
      for (const [order, kind] of STEPS.entries()) {
        if (done.has(order)) continue; // REQ-055: no repetir lo completado
        const settings = await this.settings.get(tenantId);
        const stop = await this.stopReason(run.goal, settings, kind);
        if (stop) throw new Cancelled(stop);
        const stepRow = await this.db.run(tenantId, (tx) =>
          tx.agentRunStep.upsert({
            where: { runId_order: { runId: run.id, order } },
            create: { runId: run.id, order, kind, status: 'RUNNING', startedAt: new Date() },
            update: { status: 'RUNNING', startedAt: new Date(), error: null },
          }),
        );
        try {
          const { status, output } = await this.runStep(kind, run.goal, run, settings, outputs, new Date());
          outputs[kind] = output;
          await this.db.run(tenantId, (tx) =>
            tx.agentRunStep.update({
              where: { id: stepRow.id },
              data: { status, output: output as Prisma.InputJsonValue, finishedAt: new Date() },
            }),
          );
        } catch (err) {
          await this.db.run(tenantId, (tx) =>
            tx.agentRunStep.update({
              where: { id: stepRow.id },
              data: { status: 'FAILED', error: (err as Error).message, finishedAt: new Date() },
            }),
          );
          throw err;
        }
      }
      const skipped = outputs.claude?.note;
      if (typeof skipped === 'string') return await this.finish(run, 'SKIPPED', { error: skipped });
      const raw = outputs.claude?.summary;
      const summary = typeof raw === 'string' && raw ? raw : 'Ejecución completada.';
      await this.finish(run, 'COMPLETED', { summary });
    } catch (err) {
      if (err instanceof Cancelled) {
        await this.finish(run, 'CANCELLED', { error: err.message });
      } else {
        await this.fail(run, (err as Error).message);
      }
    }
  }

  /** Por qué no puede seguir; null si puede. Si quien lo creó perdió el permiso, además lo pausa. */
  private async stopReason(goal: AgentGoal, settings: SystemSettingsView, step: StepKind): Promise<string | null> {
    if (settings.killSwitch) return 'parada de emergencia';
    // Con Claude ya terminado solo queda anotar el resultado.
    if (step === 'progress') return null;
    const now = await this.db.run(goal.tenantId, (tx) => tx.agentGoal.findUnique({ where: { id: goal.id }, select: { status: true } }));
    if (now?.status !== 'ACTIVE') return 'el agente está en pausa o detenido';
    const owner = goal.userId ? await this.access.load({ tenantId: goal.tenantId, userId: goal.userId }, 'web') : null;
    const why = whyNot(goal.kind, owner?.permissions ?? null);
    if (why) await this.pause(goal, why);
    return why;
  }

  /** Avisa a quien lo creó y a quien puede configurarlo: el primero quizá ya no entre. */
  private async pause(goal: AgentGoal, reason: string) {
    const paused = await this.db.run(goal.tenantId, async (tx) => {
      const { count } = await tx.agentGoal.updateMany({ where: { id: goal.id, status: 'ACTIVE' }, data: { status: 'PAUSED', pausedReason: reason } });
      if (count === 0) return false;
      await this.audit.record({
        tenantId: goal.tenantId, userId: goal.userId, actorType: 'SYSTEM', actorId: 'agent-runner', action: 'agent_goal.pause', entityType: 'AgentGoal', entityId: goal.id,
        before: { status: 'ACTIVE' }, after: { status: 'PAUSED', reason: 'permission' },
      }, tx);
      return true;
    });
    if (!paused) return;
    const people = new Set(await this.access.peopleWith(goal.tenantId, ['ia.configurar']));
    if (goal.userId) people.add(goal.userId);
    for (const userId of people) {
      await this.notifications.notify({ tenantId: goal.tenantId, userId }, {
        kind: 'RUN_FAILED',
        severity: 'WARNING',
        title: `El agente «${goal.title}» está en pausa`,
        body: `Se detuvo porque ${reason}.`,
        link: '/agent?tab=goals',
        entityType: 'AgentGoal',
        entityId: goal.id,
        dedupeKey: `goal:${goal.id}:paused:${Date.now()}:${userId}`,
      });
    }
  }

  /** Mientras Claude trabaja, lo corta si llega la parada, la pausa o la pérdida del permiso. */
  private watch(goal: AgentGoal) {
    const controller = new AbortController();
    const state = { reason: null as string | null };
    let busy = false;
    const timer = setInterval(() => {
      if (busy || state.reason) return;
      busy = true;
      void (async () => {
        state.reason = await this.stopReason(goal, await this.settings.get(goal.tenantId), 'claude');
        if (state.reason) controller.abort();
      })()
        // Un fallo suelto de la base no corta el trabajo: se vuelve a mirar enseguida.
        .catch((err: Error) => this.logger.warn(`no se pudo comprobar el agente ${goal.id}: ${err.name}`))
        .finally(() => (busy = false));
    }, this.watchMs);
    timer.unref();
    return { signal: controller.signal, state, end: () => clearInterval(timer) };
  }

  /** Lo que ya gastó hoy este agente frente a su propio límite. */
  private async overOwnBudget(goal: AgentGoal, now: Date): Promise<boolean> {
    const budget = budgetOf(goal);
    if (!budget) return false;
    const { _sum } = await this.db.run(goal.tenantId, (tx) => tx.agentRun.aggregate({ where: { goalId: goal.id, createdAt: { gte: startOfDayUtc(now) } }, _sum: { tokensUsed: true } }));
    return (_sum.tokensUsed ?? 0) >= budget.tokensPerDay;
  }

  private async runStep(
    kind: StepKind,
    goal: AgentGoal,
    run: AgentRun,
    settings: SystemSettingsView,
    outputs: Partial<Record<StepKind, StepOutput>>,
    now: Date,
  ): Promise<{ status: 'DONE' | 'SKIPPED'; output: StepOutput }> {
    switch (kind) {
      case 'check':
        return { status: 'DONE', output: await this.checkBudgets(goal.tenantId, settings, now) };
      case 'claude':
        return this.runClaude(goal, run, settings, outputs);
      case 'progress':
        return { status: 'DONE', output: await this.updateProgress(goal, outputs) };
    }
  }

  private async checkBudgets(tenantId: string, settings: SystemSettingsView, now: Date) {
    const since = startOfDayUtc(now);
    const agg = await this.db.run(tenantId, (tx) =>
      tx.agentRun.aggregate({ where: { createdAt: { gte: since } }, _sum: { claudeCalls: true, tokensUsed: true } }),
    );
    const claudeCalls = agg._sum.claudeCalls ?? 0;
    const tokens = agg._sum.tokensUsed ?? 0;
    const claudeAllowed =
      claudeCalls < settings.budgets.claudeRunsPerDay && tokens < settings.budgets.tokensPerDay && Boolean(this.claude?.enabled);
    if (!claudeAllowed && this.claude?.enabled) {
      // El presupuesto es de la empresa: el aviso también.
      await this.notifications.notify({ tenantId, userId: null }, {
        kind: 'BUDGET_EXHAUSTED',
        severity: 'WARNING',
        title: 'Presupuesto diario del agente agotado',
        body: `Hoy: ${claudeCalls}/${settings.budgets.claudeRunsPerDay} ejecuciones de Claude, ${tokens}/${settings.budgets.tokensPerDay} tokens. El agente sigue mañana.`,
        link: '/settings',
        dedupeKey: `budget:${since.toISOString().slice(0, 10)}`,
      });
    }
    return { claudeAllowed, claudeCalls, tokens };
  }

  private async runClaude(
    goal: AgentGoal,
    run: AgentRun,
    settings: SystemSettingsView,
    outputs: Partial<Record<StepKind, StepOutput>>,
  ) {
    // En un reintento la salida de `check` puede ser vieja: se vuelve a contar.
    const fresh = await this.checkBudgets(goal.tenantId, settings, new Date());
    if (!outputs.check?.claudeAllowed || !fresh.claudeAllowed || !this.claude) {
      return { status: 'SKIPPED' as const, output: { note: 'sin presupuesto de IA o IA desactivada' } };
    }
    if (await this.overOwnBudget(goal, new Date())) return { status: 'SKIPPED' as const, output: { note: 'este agente ya gastó su presupuesto de hoy' } };
    const guard = this.watch(goal);
    const result = await this.claude.run({
      signal: guard.signal,
      maxTurns: budgetOf(goal)?.maxTurns,
      actor: { tenantId: goal.tenantId, userId: goal.userId, sessionId: `${AGENT_SESSION_PREFIX}${run.id}`, scope: 'agent', runId: run.id },
      systemPrompt: buildSystemPrompt(goal),
      prompt: buildUserPrompt(goal),
      tooling: autonomyTooling(goal.kind, settings.autonomyPolicies),
    }).finally(guard.end);
    const tokens = (result.usage?.inputTokens ?? 0) + (result.usage?.outputTokens ?? 0);
    const who = { tenantId: goal.tenantId, userId: goal.userId };
    await this.db.run(who.tenantId, (tx) =>
      tx.agentRun.update({ where: { id: run.id }, data: { claudeCalls: { increment: 1 }, tokensUsed: { increment: tokens } } }),
    );
    if (guard.state.reason) throw new Cancelled(guard.state.reason);
    if (result.error && !result.text) throw new Error(`Claude: ${result.error}`);
    const parsed = parseRunOutput(result.text);
    const suggestions: Suggestion[] = parsed.suggestions.map((s) => ({ ...s, status: 'PENDING' }));
    // AC11 · DEC-103: nada de lo sugerido se ejecuta; lo que tiene acción interna pasa a ser una
    // ActionProposal PENDING (24 h, un uso, hash) que la persona decide en Aprobaciones pendientes.
    // La sugerencia sigue visible (derivada) y guarda el enlace a su propuesta.
    const proposals = await createAgentProposals({ db: this.db, audit: this.audit }, who, run.id, suggestions);
    const proposalCount = new Set(proposals.map((p) => p.proposalId)).size;
    for (const p of proposals) suggestions[p.index] = { ...suggestions[p.index], proposalId: p.proposalId };
    if (suggestions.length) {
      await this.notifications.notify(who, {
        kind: 'APPROVAL_PENDING',
        title: `El agente preparó ${suggestions.length} sugerencia${suggestions.length === 1 ? '' : 's'}`,
        body: `${goal.title}: ${suggestions.map((s) => s.title).slice(0, 3).join(' · ')}${proposalCount ? ` · ${proposalCount} propuesta${proposalCount === 1 ? '' : 's'} esperan tu confirmación en Aprobaciones pendientes` : ''}`,
        link: `/agent?tab=runs&run=${run.id}`,
        entityType: 'AgentRun',
        entityId: run.id,
        dedupeKey: `run:${run.id}:suggestions`,
      });
    }
    return {
      status: 'DONE' as const,
      output: { summary: parsed.summary, progressDelta: parsed.progressDelta, suggestions, tokens, warning: result.error },
    };
  }

  private async updateProgress(goal: AgentGoal, outputs: Partial<Record<StepKind, StepOutput>>) {
    const delta = Number(outputs.claude?.progressDelta ?? 0);
    if (!delta) return { delta: 0, progressCount: goal.progressCount };
    const progressCount = goal.progressCount + delta;
    const completed = goal.targetCount !== null && progressCount >= goal.targetCount;
    // Solo si sigue ACTIVE: no reabre un objetivo que la persona pausó o detuvo.
    await this.db.run(goal.tenantId, (tx) =>
      tx.agentGoal.updateMany({
        where: { id: goal.id, status: 'ACTIVE' },
        data: { progressCount, ...(completed ? { status: 'COMPLETED' } : {}) },
      }),
    );
    if (completed) {
      await this.notifications.notify({ tenantId: goal.tenantId, userId: goal.userId }, {
        kind: 'GOAL_COMPLETED',
        title: `Objetivo cumplido: ${goal.title}`,
        body: `Llegó a ${progressCount}/${goal.targetCount}.`,
        link: '/agent?tab=goals',
        entityType: 'AgentGoal',
        entityId: goal.id,
        dedupeKey: `goal:${goal.id}:completed`,
      });
    }
    return { delta, progressCount, completed };
  }

  private async finish(run: GoalRun, status: 'COMPLETED' | 'CANCELLED' | 'SKIPPED', data: { summary?: string; error?: string }) {
    await this.db.run(run.tenantId, async (tx) => {
      await tx.agentRun.update({ where: { id: run.id }, data: { status, finishedAt: new Date(), ...data } });
      if (run.backgroundTaskId) {
        await tx.backgroundTask.update({
          where: { id: run.backgroundTaskId },
          data: { status: status === 'SKIPPED' ? 'CANCELLED' : status, finishedAt: new Date(), progress: 100, error: data.error ?? null },
        });
      }
      await this.audit.record({
        ...whoOf(run),
        actorType: 'AGENT',
        actorId: 'agent-runner',
        sessionId: `${AGENT_SESSION_PREFIX}${run.id}`,
        action: `agent_run.${status.toLowerCase()}`,
        entityType: 'AgentRun',
        entityId: run.id,
        after: { goalId: run.goalId, window: run.window },
      }, tx);
    });
  }

  private async fail(run: GoalRun, error: string) {
    this.logger.error(`agent run ${run.id}: ${error}`);
    await this.db.run(run.tenantId, async (tx) => {
      await tx.agentRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), error } });
      if (run.backgroundTaskId) {
        await tx.backgroundTask.update({ where: { id: run.backgroundTaskId }, data: { status: 'FAILED', finishedAt: new Date(), error } });
      }
      await this.audit.record({
        ...whoOf(run),
        actorType: 'SYSTEM',
        actorId: 'agent-runner',
        sessionId: `${AGENT_SESSION_PREFIX}${run.id}`,
        action: 'agent_run.failed',
        entityType: 'AgentRun',
        entityId: run.id,
        after: { goalId: run.goalId, window: run.window },
      }, tx);
    });
    await this.notifications.notify(whoOf(run), {
      kind: 'RUN_FAILED',
      severity: 'WARNING',
      title: 'Falló una ejecución del agente',
      body: error.slice(0, 500),
      link: `/agent?tab=runs&run=${run.id}`,
      entityType: 'AgentRun',
      entityId: run.id,
      dedupeKey: `run:${run.id}:failed`,
    });
  }
}
