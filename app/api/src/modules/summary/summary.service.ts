import { Injectable } from '@nestjs/common';
import { requirePerson, visibleGoals, visiblePlans, visibleProposals, type Viewer } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { ACTIVITY_ACTIONS } from './summary.schemas.js';

const DAY_MS = 86_400_000;
const ACTIVITY_LIMIT = 10;

export type AttentionSeverity = 'info' | 'warning' | 'error';

export interface AttentionItem {
  key: string;
  count: number;
  severity: AttentionSeverity;
}

@Injectable()
export class SummaryService {
  constructor(private readonly db: TenantDb) {}

  /** Lo pendiente de la persona y lo que ha pasado en lo que ella puede ver. */
  async get(viewer: Viewer, period: number) {
    return this.db.run(viewer.tenantId, (tx) => this.build(tx, viewer, period));
  }

  private async build(tx: TenantTx, viewer: Viewer, period: number) {
    const now = new Date();
    const start = new Date(now.getTime() - period * DAY_MS);
    const failedSince = new Date(now.getTime() - 7 * DAY_MS);
    const userId = requirePerson(viewer);
    const plans = visiblePlans(viewer);

    const pendingProposals = await tx.actionProposal.count({ where: { AND: [visibleProposals(viewer), { status: 'PENDING', expiresAt: { gt: now } }] } });
    const pendingPlans = await tx.agentPlan.count({ where: { ...plans, status: 'PROPOSED', expiresAt: { gt: now } } });
    const plansAttention = await tx.agentPlan.count({ where: { ...plans, status: 'NEEDS_ATTENTION', updatedAt: { gte: failedSince } } });
    const plansRunning = await tx.agentPlan.count({ where: { ...plans, status: { in: ['APPROVED', 'RUNNING'] } } });
    const failedTasks = await tx.backgroundTask.count({ where: { status: 'FAILED', updatedAt: { gte: failedSince } } });
    const tasksRunning = await tx.backgroundTask.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } });
    const unreadNotifications = await tx.notification.count({
      where: { OR: [{ userId }, { userId: null }], readAt: null, reads: { none: { userId } } },
    });
    const auditRows = await tx.auditEvent.findMany({
      where: { action: { in: [...ACTIVITY_ACTIONS] }, occurredAt: { gte: start }, ...(await this.visibleEvents(tx, viewer, start)) },
      orderBy: { occurredAt: 'desc' },
      take: ACTIVITY_LIMIT,
      select: {
        id: true,
        action: true,
        actorType: true,
        actorId: true,
        entityType: true,
        entityId: true,
        after: true,
        occurredAt: true,
      },
    });

    // Solo entran las que tienen algo pendiente, de más a menos urgente.
    const attention: AttentionItem[] = [
      { key: 'pending_plans', count: pendingPlans, severity: 'warning' as const },
      { key: 'plans_attention', count: plansAttention, severity: 'warning' as const },
      { key: 'pending_proposals', count: pendingProposals, severity: 'warning' as const },
      { key: 'failed_tasks', count: failedTasks, severity: 'error' as const },
      { key: 'unread_notifications', count: unreadNotifications, severity: 'info' as const },
    ].filter((item) => item.count > 0);

    const subjects = await this.resolveSubjects(tx, viewer, auditRows);
    const activity = auditRows.map((row) => ({
      id: row.id,
      action: row.action,
      actorType: row.actorType,
      actorId: row.actorId,
      entityType: row.entityType,
      entityId: row.entityId,
      subject: subjects.get(`${row.entityType}:${row.entityId}`) ?? null,
      detail: pickDetail(row.after),
      occurredAt: row.occurredAt,
    }));

    return {
      period,
      generatedAt: now,
      attention,
      activity,
      health: { tasksRunning, tasksFailed: failedTasks, plansRunning },
    };
  }

  // Lo que hizo ella y lo que ocurrió con sus planes, objetivos y ejecuciones (o con los de
  // toda la empresa si puede verlos). Lo que no es de una persona concreta, para todos.
  private async visibleEvents(tx: TenantTx, viewer: Viewer, since: Date): Promise<Prisma.AuditEventWhereInput> {
    const plans = visiblePlans(viewer);
    const goals = visibleGoals(viewer);
    const personal = ['AgentPlan', 'AgentGoal', 'AgentRun', 'ActionProposal'];
    const or: Prisma.AuditEventWhereInput[] = [{ userId: viewer.userId }, { entityType: { notIn: personal } }];
    if ('userId' in plans) {
      const own = await tx.agentPlan.findMany({ where: { ...plans, updatedAt: { gte: since } }, select: { id: true } });
      or.push({ entityType: 'AgentPlan', entityId: { in: own.map((p) => p.id) } });
    } else or.push({ entityType: 'AgentPlan' });
    if ('userId' in goals) {
      const own = await tx.agentGoal.findMany({ where: goals, select: { id: true } });
      const goalIds = own.map((g) => g.id);
      const runs = await tx.agentRun.findMany({ where: { goalId: { in: goalIds }, createdAt: { gte: since } }, select: { id: true } });
      or.push({ entityType: 'AgentGoal', entityId: { in: goalIds } }, { entityType: 'AgentRun', entityId: { in: runs.map((r) => r.id) } });
    } else or.push({ entityType: { in: ['AgentGoal', 'AgentRun'] } });
    // Lo que otra persona decidió sobre las suyas.
    const proposals = await tx.actionProposal.findMany({ where: { userId: viewer.userId, createdAt: { gte: since } }, select: { id: true } });
    or.push({ entityType: 'ActionProposal', entityId: { in: proposals.map((p) => p.id) } });
    return { OR: or };
  }

  // Nombre legible de la entidad de cada evento (una consulta por tipo).
  private async resolveSubjects(tx: TenantTx, viewer: Viewer, rows: { entityType: string; entityId: string }[]): Promise<Map<string, string>> {
    const ids = (type: string) => [...new Set(rows.filter((r) => r.entityType === type).map((r) => r.entityId))];
    const out = new Map<string, string>();
    const plans = ids('AgentPlan').length ? await tx.agentPlan.findMany({ where: { id: { in: ids('AgentPlan') }, ...visiblePlans(viewer) }, select: { id: true, title: true } }) : [];
    const goals = ids('AgentGoal').length ? await tx.agentGoal.findMany({ where: { id: { in: ids('AgentGoal') }, ...visibleGoals(viewer) }, select: { id: true, title: true } }) : [];
    const runs = ids('AgentRun').length
      ? await tx.agentRun.findMany({ where: { id: { in: ids('AgentRun') }, goal: visibleGoals(viewer) }, select: { id: true, goal: { select: { title: true } } } })
      : [];
    const proposals = ids('ActionProposal').length
      ? await tx.actionProposal.findMany({ where: { id: { in: ids('ActionProposal') }, ...visibleProposals(viewer) }, select: { id: true, summary: true } })
      : [];
    for (const p of plans) out.set(`AgentPlan:${p.id}`, p.title);
    for (const g of goals) out.set(`AgentGoal:${g.id}`, g.title);
    for (const r of runs) out.set(`AgentRun:${r.id}`, r.goal.title);
    for (const p of proposals) out.set(`ActionProposal:${p.id}`, p.summary);
    return out;
  }
}

// Del `after` del evento solo se expone lo que ayuda a redactar la frase
// (estado nuevo), nunca el JSON completo.
function pickDetail(after: unknown): string | null {
  if (!after || typeof after !== 'object') return null;
  const { status } = after as Record<string, unknown>;
  return typeof status === 'string' ? status : null;
}
