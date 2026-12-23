import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SystemSettingsService, type SystemSettingsView } from '../../core/system-settings/system-settings.service.js';
import { SearchDefinitionsService } from '../search-definitions/search-definitions.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { AgentGoal, AgentRun, Prisma } from '../../generated/prisma/client.js';
import { createAgentProposals } from '../assistant/proposals/agent-proposals.js';
import { autonomyTooling } from './autonomy-tooling.js';
import { buildSystemPrompt, buildUserPrompt, parseRunOutput, type CollectedItem, type Suggestion } from './agent-prompt.js';
import { ClaudeRunner } from './claude-runner.js';

// Pasos fijos de cada ejecución (REQ-055): el orden es la clave de reanudación.
export const STEPS = ['check', 'searches', 'collect', 'claude', 'progress'] as const;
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

class Cancelled extends Error {}

const PROPOSAL_TO_SUGGESTION: Record<string, NonNullable<Suggestion['status']>> = {
  PENDING: 'PENDING',
  CONFIRMED: 'ACCEPTED',
  REJECTED: 'DISMISSED',
  EXPIRED: 'EXPIRED',
  FAILED: 'FAILED',
};

type StepOutput = Record<string, unknown>;

@Injectable()
export class AgentRunsService {
  private readonly logger = new Logger(AgentRunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
    private readonly searches: SearchDefinitionsService,
    @Optional() private readonly claude?: ClaudeRunner,
  ) {}

  // ---------- Lectura (API) ----------

  async list(goalId?: string) {
    return this.prisma.agentRun.findMany({
      where: goalId ? { goalId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { goal: { select: { id: true, title: true, kind: true } } },
    });
  }

  async get(id: string) {
    const run = await this.prisma.agentRun.findUnique({
      where: { id },
      include: { steps: { orderBy: { order: 'asc' } }, goal: true },
    });
    if (!run) throw new NotFoundException('agent run not found');
    return { ...run, steps: await Promise.all(run.steps.map((step) => this.withProposalStatus(step))) };
  }

  // Una sola fuente de verdad: el estado de una sugerencia con propuesta es el de su ActionProposal
  // (PENDING→PENDING, CONFIRMED→ACCEPTED, REJECTED→DISMISSED, EXPIRED/FAILED tal cual).
  private async withProposalStatus<T extends { kind: string; output: unknown }>(step: T): Promise<T> {
    const output = step.output as { suggestions?: Suggestion[] } | null;
    const linked = (output?.suggestions ?? []).map((s) => s.proposalId).filter((id): id is string => Boolean(id));
    if (step.kind !== 'claude' || !output?.suggestions || linked.length === 0) return step;
    const rows = await this.prisma.actionProposal.findMany({ where: { id: { in: linked } }, select: { id: true, status: true } });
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
    runId: string,
    index: number,
    status: 'ACCEPTED' | 'DISMISSED',
    client: ClientName,
    // Solo en la API: ProposalsService decide las sugerencias que tienen propuesta.
    proposals?: { confirm(id: string, client: ClientName): Promise<unknown>; reject(id: string, client: ClientName): Promise<unknown> },
  ) {
    if (client !== 'web') {
      await this.audit.record({ actorType: 'AGENT', actorId: client, action: 'agent_run.suggestion_denied', entityType: 'AgentRun', entityId: runId });
      throw new ForbiddenException('only the person decides suggestions');
    }
    const step = await this.prisma.agentRunStep.findUnique({ where: { runId_order: { runId, order: STEPS.indexOf('claude') } } });
    const output = (step?.output ?? null) as { suggestions?: Suggestion[] } | null;
    const suggestion = output?.suggestions?.[index];
    if (!step || !suggestion) throw new NotFoundException('suggestion not found');
    if (suggestion.proposalId) {
      // Aceptar = confirmar su propuesta y descartar = rechazarla, con todas sus reglas (solo web, parada,
      // caducidad, hash, un uso). Si la propuesta lo impide, el error sube y nada cambia. No se guarda un
      // estado propio: al leer el run se deriva de la propuesta.
      if (!proposals) throw new BadRequestException('this suggestion is decided from its proposal');
      const [current] = (await this.withProposalStatus({ kind: 'claude', output: { suggestions: [suggestion] } })).output.suggestions;
      if (current.status && current.status !== 'PENDING') throw new BadRequestException('suggestion already decided');
      if (status === 'ACCEPTED') await proposals.confirm(suggestion.proposalId, client);
      else await proposals.reject(suggestion.proposalId, client);
      await this.audit.record({
        actorType: 'PERSON',
        actorId: client,
        action: `agent_run.suggestion_${status.toLowerCase()}`,
        entityType: 'AgentRun',
        entityId: runId,
        after: { index, type: suggestion.type, title: suggestion.title, proposalId: suggestion.proposalId },
      });
      const after = await this.prisma.actionProposal.findMany({ where: { id: { in: [suggestion.proposalId] } }, select: { id: true, status: true } });
      return { ...suggestion, status: PROPOSAL_TO_SUGGESTION[after[0]?.status ?? ''] ?? status };
    }
    if (suggestion.status && suggestion.status !== 'PENDING') throw new BadRequestException('suggestion already decided');
    const suggestions = output!.suggestions!.map((s, i) => (i === index ? { ...s, status } : s));
    await this.prisma.agentRunStep.update({
      where: { id: step.id },
      data: { output: { ...output, suggestions } as Prisma.InputJsonValue },
    });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: `agent_run.suggestion_${status.toLowerCase()}`,
      entityType: 'AgentRun',
      entityId: runId,
      after: { index, type: suggestion.type, title: suggestion.title },
    });
    return { ...suggestion, status };
  }

  // ---------- Worker ----------

  /**
   * Arranque del worker (rápido, sin Claude): las de esta ventana vuelven a
   * QUEUED para que el siguiente tick las reanude; las viejas → FAILED.
   */
  async recover(now = new Date()) {
    const open = await this.prisma.agentRun.findMany({ where: { status: { in: ['QUEUED', 'RUNNING'] } } });
    const current = windowKey(now);
    for (const run of open) {
      if (run.window === current) {
        await this.prisma.agentRun.update({ where: { id: run.id }, data: { status: 'QUEUED' } });
      } else {
        await this.fail(run, 'interrumpida por un reinicio del worker');
      }
    }
  }

  /** Un tick: una ejecución por objetivo activo y ventana. */
  async tick(now = new Date()) {
    const settings = await this.settings.get();
    if (settings.killSwitch) return { started: 0, reason: 'kill_switch' as const };
    const window = windowKey(now);
    let started = 0;
    // Primero las reencoladas por recover() (REQ-055: retoman sin repetir).
    const queued = await this.prisma.agentRun.findMany({ where: { status: { in: ['QUEUED'] }, window } });
    for (const run of queued) await this.safely(run.id, () => this.execute(run.id));
    const goals = await this.prisma.agentGoal.findMany({ where: { status: 'ACTIVE' } });
    for (const goal of goals) {
      const run = await this.claim(goal, window);
      if (!run) continue;
      started++;
      // Un objetivo que falla no impide procesar los demás en este tick.
      await this.safely(run.id, () => this.execute(run.id));
    }
    // Ejecuciones colgadas (proceso vivo pero bloqueado) → FAILED.
    const stale = await this.prisma.agentRun.findMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - STALE_RUN_MS) } },
    });
    for (const run of stale) await this.fail(run, 'sin terminar tras 30 minutos');
    return { started };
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
      return await this.prisma.$transaction(async (tx) => {
        const task = await tx.backgroundTask.create({
          data: { type: 'agent_run', idempotencyKey: `goal:${goal.id}:${window}`, executor: 'CLAUDE_CODE' },
        });
        return tx.agentRun.create({ data: { goalId: goal.id, window, backgroundTaskId: task.id } });
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') return null; // ya existe en esta ventana
      throw err;
    }
  }

  async execute(runId: string) {
    const now = new Date();
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId }, include: { goal: true, steps: true } });
    if (!run || !['QUEUED', 'RUNNING'].includes(run.status)) return;
    await this.prisma.agentRun.update({ where: { id: run.id }, data: { status: 'RUNNING', startedAt: run.startedAt ?? now } });
    if (run.backgroundTaskId) {
      await this.prisma.backgroundTask.update({
        where: { id: run.backgroundTaskId },
        data: { status: 'RUNNING', startedAt: now, attempts: { increment: 1 } },
      });
    }
    const done = new Map(run.steps.filter((s) => s.status === 'DONE' || s.status === 'SKIPPED').map((s) => [s.order, s]));
    const outputs: Partial<Record<StepKind, StepOutput>> = {};
    for (const s of done.values()) outputs[STEPS[s.order]] = (s.output ?? {}) as StepOutput;

    try {
      for (const [order, kind] of STEPS.entries()) {
        if (done.has(order)) continue; // REQ-055: no repetir lo completado
        const settings = await this.settings.get();
        if (settings.killSwitch) throw new Cancelled('parada de emergencia');
        const stepRow = await this.prisma.agentRunStep.upsert({
          where: { runId_order: { runId: run.id, order } },
          create: { runId: run.id, order, kind, status: 'RUNNING', startedAt: new Date() },
          update: { status: 'RUNNING', startedAt: new Date(), error: null },
        });
        try {
          const { status, output } = await this.runStep(kind, run.goal, run, settings, outputs, new Date());
          outputs[kind] = output;
          await this.prisma.agentRunStep.update({
            where: { id: stepRow.id },
            data: { status, output: output as Prisma.InputJsonValue, finishedAt: new Date() },
          });
        } catch (err) {
          await this.prisma.agentRunStep.update({
            where: { id: stepRow.id },
            data: { status: 'FAILED', error: (err as Error).message, finishedAt: new Date() },
          });
          throw err;
        }
      }
      const raw = outputs.claude?.summary ?? outputs.collect?.note;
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
        return { status: 'DONE', output: await this.checkBudgets(settings, now) };
      case 'searches':
        return this.runSearches(goal, settings, now);
      case 'collect':
        return { status: 'DONE', output: await this.collect(goal, run) };
      case 'claude':
        return this.runClaude(goal, run, settings, outputs);
      case 'progress':
        return { status: 'DONE', output: await this.updateProgress(goal, outputs) };
    }
  }

  private async checkBudgets(settings: SystemSettingsView, now: Date) {
    const since = startOfDayUtc(now);
    const agg = await this.prisma.agentRun.aggregate({
      where: { createdAt: { gte: since } },
      _sum: { claudeCalls: true, tokensUsed: true },
    });
    const claudeCalls = agg._sum.claudeCalls ?? 0;
    const tokens = agg._sum.tokensUsed ?? 0;
    const claudeAllowed =
      claudeCalls < settings.budgets.claudeRunsPerDay && tokens < settings.budgets.tokensPerDay && Boolean(this.claude?.enabled);
    if (!claudeAllowed && this.claude?.enabled) {
      await this.notifications.notify({
        kind: 'BUDGET_EXHAUSTED',
        severity: 'WARNING',
        title: 'Presupuesto diario del agente agotado',
        body: `Hoy: ${claudeCalls}/${settings.budgets.claudeRunsPerDay} ejecuciones de Claude, ${tokens}/${settings.budgets.tokensPerDay} tokens. Sigue buscando sin IA hasta mañana.`,
        link: '/settings',
        dedupeKey: `budget:${since.toISOString().slice(0, 10)}`,
      });
    }
    return { claudeAllowed, claudeCalls, tokens };
  }

  private async runSearches(goal: AgentGoal, settings: SystemSettingsView, now: Date) {
    if (!goal.searchDefinitionIds.length) return { status: 'SKIPPED' as const, output: { note: 'sin búsquedas vinculadas' } };
    const decision = await this.settings.check('search');
    if (!decision.allowed) throw new Cancelled('parada de emergencia');
    if (decision.level !== 'AUTONOMOUS') {
      return { status: 'SKIPPED' as const, output: { note: 'la política de búsqueda no es autónoma' } };
    }
    const today = await this.prisma.discoveryRun.count({
      where: { trigger: 'AGENT', startedAt: { gte: startOfDayUtc(now) } },
    });
    let budgetLeft = settings.budgets.searchesPerDay - today;
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const id of goal.searchDefinitionIds) {
      if (budgetLeft <= 0) {
        results.push({ id, ok: false, error: 'presupuesto de búsquedas agotado' });
        continue;
      }
      try {
        // Una búsqueda crea una DiscoveryRun por fuente: es la unidad del presupuesto.
        const created = await this.searches.triggerRuns(id, 'system', 'AGENT');
        budgetLeft -= Array.isArray(created) ? Math.max(created.length, 1) : 1;
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: (err as Error).message });
      }
    }
    return { status: 'DONE' as const, output: { results, searchBudgetLeft: Math.max(budgetLeft, 0) } };
  }

  private async collect(goal: AgentGoal, run: AgentRun) {
    const last = await this.prisma.agentRun.findFirst({
      where: { goalId: goal.id, status: 'COMPLETED', id: { not: run.id } },
      orderBy: { createdAt: 'desc' },
      select: { startedAt: true },
    });
    const since = last?.startedAt ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
    let items: CollectedItem[];
    if (goal.kind === 'JOBS') {
      const opps = await this.prisma.jobOpportunity.findMany({
        where: { detectedAt: { gte: since } },
        orderBy: { detectedAt: 'desc' },
        take: 50,
        include: { company: { select: { name: true } }, assessments: { orderBy: { createdAt: 'desc' }, take: 1, select: { score: true, disqualified: true } } },
      });
      items = opps
        .filter((o) => !o.assessments[0]?.disqualified)
        .map((o) => ({ kind: 'opportunity' as const, id: o.id, title: o.title, company: o.company.name, score: o.assessments[0]?.score ?? null }));
    } else {
      const targets = await this.prisma.companyTarget.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { company: { select: { name: true } }, assessments: { orderBy: { createdAt: 'desc' }, take: 1, select: { score: true, disqualified: true } } },
      });
      items = targets
        .filter((t) => !t.assessments[0]?.disqualified)
        .map((t) => ({ kind: 'company_target' as const, id: t.id, title: t.company.name, company: t.company.name, score: t.assessments[0]?.score ?? null }));
    }
    items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return { since: since.toISOString(), count: items.length, items: items.slice(0, 15) };
  }

  private async runClaude(
    goal: AgentGoal,
    run: AgentRun,
    settings: SystemSettingsView,
    outputs: Partial<Record<StepKind, StepOutput>>,
  ) {
    // En un reintento la salida de `check` puede ser vieja: se vuelve a contar.
    const fresh = await this.checkBudgets(settings, new Date());
    if (!outputs.check?.claudeAllowed || !fresh.claudeAllowed || !this.claude) {
      return { status: 'SKIPPED' as const, output: { note: 'sin presupuesto de IA o IA desactivada' } };
    }
    const items = (outputs.collect?.items ?? []) as CollectedItem[];
    const result = await this.claude.run({
      systemPrompt: buildSystemPrompt(goal, settings.autonomyPolicies),
      prompt: buildUserPrompt(goal, items),
      tooling: autonomyTooling(goal.kind, settings.autonomyPolicies, await this.blockedActions(settings, outputs)),
    });
    const tokens = (result.usage?.inputTokens ?? 0) + (result.usage?.outputTokens ?? 0);
    await this.prisma.agentRun.update({
      where: { id: run.id },
      data: { claudeCalls: { increment: 1 }, tokensUsed: { increment: tokens } },
    });
    if (result.error && !result.text) throw new Error(`Claude: ${result.error}`);
    const parsed = parseRunOutput(result.text);
    const suggestions: Suggestion[] = parsed.suggestions.map((s) => ({ ...s, status: 'PENDING' }));
    // AC11 · DEC-103: nada de lo sugerido se ejecuta; lo que tiene acción interna pasa a ser una
    // ActionProposal PENDING (24 h, un uso, hash) que la persona decide en Aprobaciones pendientes.
    // La sugerencia sigue visible (derivada) y guarda el enlace a su propuesta.
    const proposals = await createAgentProposals({ prisma: this.prisma, audit: this.audit }, run.id, suggestions);
    const proposalCount = new Set(proposals.map((p) => p.proposalId)).size;
    for (const p of proposals) suggestions[p.index] = { ...suggestions[p.index], proposalId: p.proposalId };
    if (suggestions.length) {
      await this.notifications.notify({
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

  // Sin presupuesto de búsquedas, Claude no recibe trigger_search/run_osm_search.
  private async blockedActions(settings: SystemSettingsView, outputs: Partial<Record<StepKind, StepOutput>>) {
    const left =
      typeof outputs.searches?.searchBudgetLeft === 'number'
        ? outputs.searches.searchBudgetLeft
        : settings.budgets.searchesPerDay -
          (await this.prisma.discoveryRun.count({ where: { trigger: 'AGENT', startedAt: { gte: startOfDayUtc(new Date()) } } }));
    return left > 0 ? [] : (['search'] as const);
  }

  private async updateProgress(goal: AgentGoal, outputs: Partial<Record<StepKind, StepOutput>>) {
    const delta = Number(outputs.claude?.progressDelta ?? 0);
    if (!delta) return { delta: 0, progressCount: goal.progressCount };
    const progressCount = goal.progressCount + delta;
    const completed = goal.targetCount !== null && progressCount >= goal.targetCount;
    // Solo si sigue ACTIVE: no reabre un objetivo que la persona pausó o detuvo.
    await this.prisma.agentGoal.updateMany({
      where: { id: goal.id, status: 'ACTIVE' },
      data: { progressCount, ...(completed ? { status: 'COMPLETED' } : {}) },
    });
    if (completed) {
      await this.notifications.notify({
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

  private async finish(run: AgentRun, status: 'COMPLETED' | 'CANCELLED', data: { summary?: string; error?: string }) {
    await this.prisma.agentRun.update({ where: { id: run.id }, data: { status, finishedAt: new Date(), ...data } });
    if (run.backgroundTaskId) {
      await this.prisma.backgroundTask.update({
        where: { id: run.backgroundTaskId },
        data: { status, finishedAt: new Date(), progress: 100, error: data.error ?? null },
      });
    }
    await this.audit.record({
      actorType: 'AGENT',
      actorId: 'agent-runner',
      action: `agent_run.${status.toLowerCase()}`,
      entityType: 'AgentRun',
      entityId: run.id,
      after: { goalId: run.goalId, window: run.window, ...data },
    });
  }

  private async fail(run: AgentRun, error: string) {
    this.logger.error(`agent run ${run.id}: ${error}`);
    await this.prisma.agentRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), error } });
    if (run.backgroundTaskId) {
      await this.prisma.backgroundTask.update({
        where: { id: run.backgroundTaskId },
        data: { status: 'FAILED', finishedAt: new Date(), error },
      });
    }
    await this.audit.record({
      actorType: 'SYSTEM',
      actorId: 'agent-runner',
      action: 'agent_run.failed',
      entityType: 'AgentRun',
      entityId: run.id,
      after: { goalId: run.goalId, error },
    });
    await this.notifications.notify({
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
