import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { requirePerson, visiblePlans, type Viewer } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { bareToolName } from '../assistant/runtime/mcp-tool-name.js';
import type { ListAgentPlansQuery } from './agent-plans.schemas.js';

// Planes activos: aún no han llegado a un estado final.
export const ACTIVE_PLAN_STATUSES = ['PROPOSED', 'APPROVED', 'RUNNING'] as const;

const SUMMARY_MAX = 2000;
const FINDINGS_MAX = 20;
const OUT_OF_SCOPE_MAX = 10;
const PARAMS_MAX = 500;
const ERROR_MAX = 1000;
// Mismo criterio que la proyección de la memoria (src/knowledge): lista blanca de tipos, tope de ids por tipo.
const REF_TYPES = ['KnowledgeNode'] as const;
const MAX_REFS = 50;

/* eslint-disable @typescript-eslint/no-explicit-any */
// Informe resumido del paso: sin volcar el JSON completo.
export function reportView(report: unknown) {
  if (!report || typeof report !== 'object') return null;
  const r = report as Record<string, any>;
  return {
    status: r.status ?? null,
    summary: typeof r.summary === 'string' ? r.summary.slice(0, SUMMARY_MAX) : '',
    findings: Array.isArray(r.findings) ? r.findings.slice(0, FINDINGS_MAX) : [],
    refs: refsView(r.refs),
    outOfScope: Array.isArray(r.outOfScope) ? r.outOfScope.slice(0, OUT_OF_SCOPE_MAX).map(outOfScopeView) : [],
  };
}

function refsView(refs: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!refs || typeof refs !== 'object' || Array.isArray(refs)) return out;
  for (const type of REF_TYPES) {
    if (!Object.prototype.hasOwnProperty.call(refs, type)) continue;
    const ids = (refs as Record<string, unknown>)[type];
    if (Array.isArray(ids)) out[type] = ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_REFS);
  }
  return out;
}

function outOfScopeView(o: any) {
  let params = '';
  try {
    params = JSON.stringify(o?.params ?? {}) ?? '';
  } catch {
    params = '';
  }
  return { tool: String(o?.tool ?? ''), params: params.slice(0, PARAMS_MAX), reason: typeof o?.reason === 'string' ? o.reason : '' };
}

export function stepView(s: any, detail: boolean) {
  return {
    order: s.order,
    wave: s.wave,
    subagentType: s.subagentType,
    title: s.title,
    ...(detail ? { instructions: s.instructions, tools: s.tools, skills: s.skills, dependsOn: s.dependsOn } : {}),
    status: s.status,
    currentAction: s.status === 'RUNNING' ? (s.currentAction ?? null) : null,
    report: detail ? reportView(s.report) : null,
    claudeCalls: s.claudeCalls,
    tokensUsed: s.tokensUsed,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    error: typeof s.error === 'string' ? s.error.slice(0, ERROR_MAX) : s.error,
    // Registro de acciones: solo en el detalle (GET /agent-plans/:id).
    ...(detail && Array.isArray(s.actions) ? { actions: s.actions.map(actionView) } : {}),
  };
}

function actionView(a: any) {
  return { id: a.id, tool: bareToolName(String(a.tool ?? '')), input: a.input ?? null, result: a.result ?? null, ok: a.ok ?? null, startedAt: a.startedAt, finishedAt: a.finishedAt ?? null };
}

export function planView(p: any, detail = true) {
  return {
    id: p.id,
    title: p.title,
    skill: p.skill,
    scope: p.scope,
    sessionId: p.sessionId,
    origin: p.origin,
    questions: p.questions,
    contemplates: p.contemplates,
    limits: p.limits,
    budget: p.budget,
    claudeCalls: p.claudeCalls,
    tokensUsed: p.tokensUsed,
    hash: p.hash,
    status: p.status,
    summary: p.summary,
    error: p.error,
    expiresAt: p.expiresAt,
    approvedAt: p.approvedAt,
    rejectedAt: p.rejectedAt,
    startedAt: p.startedAt,
    finishedAt: p.finishedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    steps: (p.steps ?? []).map((s: any) => stepView(s, detail)),
  };
}

@Injectable()
export class AgentPlansReadService {
  private readonly logger = new Logger(AgentPlansReadService.name);

  constructor(private readonly db: TenantDb) {}

  // El ámbito del plan es el de la conversación, si es de esta persona; si no, «agent».
  async scopeFor(viewer: Viewer, sessionId?: string): Promise<{ scope: string; sessionId?: string }> {
    if (!sessionId) return { scope: 'agent' };
    try {
      const session = await this.db.run(viewer.tenantId, (tx) =>
        tx.assistantSession.findFirst({ where: { id: sessionId, userId: requirePerson(viewer) }, select: { scope: true } }),
      );
      if (session) return { scope: session.scope, sessionId };
      this.logger.warn(`scopeFor: la sesión ${sessionId} no existe; el plan usa el ámbito «agent»`);
    } catch (err) {
      this.logger.warn(`scopeFor: error de BD al leer la sesión ${sessionId}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { scope: 'agent' };
  }

  async list(viewer: Viewer, q: ListAgentPlansQuery) {
    const where: Record<string, unknown> = { ...visiblePlans(viewer) };
    if (q.status) where.status = q.status;
    else if (q.active === 'true') where.status = { in: [...ACTIVE_PLAN_STATUSES] };
    if (q.sessionId) where.sessionId = q.sessionId;
    const { rows, total } = await this.db.run(viewer.tenantId, async (tx) => ({
      rows: await tx.agentPlan.findMany({ where, orderBy: { createdAt: 'desc' }, skip: q.offset, take: q.limit, include: { steps: { orderBy: { order: 'asc' } } } }),
      total: await tx.agentPlan.count({ where }),
    }));
    return { items: rows.map((p) => planView(p, false)), total, limit: q.limit, offset: q.offset };
  }

  async get(viewer: Viewer, id: string) {
    const plan = await this.db.run(viewer.tenantId, (tx) =>
      tx.agentPlan.findFirst({
        where: { id, ...visiblePlans(viewer) },
        include: { steps: { orderBy: { order: 'asc' }, include: { actions: { orderBy: { startedAt: 'asc' }, take: 200 } } } },
      }),
    );
    if (!plan) throw new NotFoundException('plan no encontrado');
    return planView(plan, true);
  }

  // Indicador global de la web: pasos en curso/en cola y planes aprobados o corriendo.
  async activity(viewer: Viewer) {
    const { steps, plans } = await this.db.run(viewer.tenantId, async (tx) => ({
      steps: await tx.agentPlanStep.findMany({
        where: { status: { in: ['RUNNING', 'QUEUED'] }, plan: visiblePlans(viewer) },
        orderBy: [{ planId: 'asc' }, { order: 'asc' }],
        include: { plan: { select: { id: true, title: true } } },
      }),
      plans: await tx.agentPlan.findMany({ where: { status: { in: ['APPROVED', 'RUNNING'] }, ...visiblePlans(viewer) }, orderBy: { createdAt: 'desc' } }),
    }));
    return {
      steps: steps.map((s) => ({ planId: s.planId, planTitle: s.plan.title, order: s.order, wave: s.wave, subagentType: s.subagentType, title: s.title, status: s.status, startedAt: s.startedAt, currentAction: s.status === 'RUNNING' ? s.currentAction : null })),
      plans: plans.map((p) => ({ id: p.id, title: p.title, status: p.status, startedAt: p.startedAt, approvedAt: p.approvedAt })),
    };
  }
}
