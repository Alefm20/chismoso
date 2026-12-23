import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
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
  constructor(private readonly prisma: PrismaService) {}

  async get(period: number) {
    const now = new Date();
    const start = new Date(now.getTime() - period * DAY_MS);
    const failedSince = new Date(now.getTime() - 7 * DAY_MS);
    const { prisma } = this;

    const [
      pendingProposals,
      pendingPlans,
      plansAttention,
      failedTasks,
      unreadNotifications,
      tasksRunning,
      plansRunning,
      auditRows,
    ] = await Promise.all([
      prisma.actionProposal.count({ where: { status: 'PENDING', expiresAt: { gt: now } } }),
      prisma.agentPlan.count({ where: { status: 'PROPOSED', expiresAt: { gt: now } } }),
      prisma.agentPlan.count({ where: { status: 'NEEDS_ATTENTION', updatedAt: { gte: failedSince } } }),
      prisma.backgroundTask.count({ where: { status: 'FAILED', updatedAt: { gte: failedSince } } }),
      prisma.notification.count({ where: { readAt: null } }),
      prisma.backgroundTask.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } }),
      prisma.agentPlan.count({ where: { status: { in: ['APPROVED', 'RUNNING'] } } }),
      prisma.auditEvent.findMany({
        where: { action: { in: [...ACTIVITY_ACTIONS] }, occurredAt: { gte: start } },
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
      }),
    ]);

    // Solo entran las que tienen algo pendiente, de más a menos urgente.
    const attention: AttentionItem[] = [
      { key: 'pending_plans', count: pendingPlans, severity: 'warning' as const },
      { key: 'plans_attention', count: plansAttention, severity: 'warning' as const },
      { key: 'pending_proposals', count: pendingProposals, severity: 'warning' as const },
      { key: 'failed_tasks', count: failedTasks, severity: 'error' as const },
      { key: 'unread_notifications', count: unreadNotifications, severity: 'info' as const },
    ].filter((item) => item.count > 0);

    const subjects = await this.resolveSubjects(auditRows);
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

  // Nombre legible de la entidad de cada evento (una consulta por tipo).
  private async resolveSubjects(rows: { entityType: string; entityId: string }[]): Promise<Map<string, string>> {
    const ids = (type: string) => [...new Set(rows.filter((r) => r.entityType === type).map((r) => r.entityId))];
    const out = new Map<string, string>();
    const { prisma } = this;
    const [plans, goals, runs, proposals] = await Promise.all([
      ids('AgentPlan').length ? prisma.agentPlan.findMany({ where: { id: { in: ids('AgentPlan') } }, select: { id: true, title: true } }) : [],
      ids('AgentGoal').length ? prisma.agentGoal.findMany({ where: { id: { in: ids('AgentGoal') } }, select: { id: true, title: true } }) : [],
      ids('AgentRun').length ? prisma.agentRun.findMany({ where: { id: { in: ids('AgentRun') } }, select: { id: true, goal: { select: { title: true } } } }) : [],
      ids('ActionProposal').length ? prisma.actionProposal.findMany({ where: { id: { in: ids('ActionProposal') } }, select: { id: true, summary: true } }) : [],
    ]);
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
