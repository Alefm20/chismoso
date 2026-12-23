import { Injectable } from '@nestjs/common';
import type { PermissionKey } from '../../core/auth/permission-registry.js';
import { requirePerson, visibleGoals, visiblePlans, visibleProposals, type Viewer } from '../../core/context/identity.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { summaryFor } from '../assistant/proposals/proposal-actions.js';
import { DEFAULT_TZ, todayIn } from '../fx/exchange-rate.service.js';
import { staleRates } from '../fx/stale-rates.js';
import { unread } from '../notifications/notifications.service.js';
import { PENDING_RECIPE } from '../collection/strategies.service.js';
import { priceChanges } from './price-changes.js';
import { ACTIVITY_ACTIONS } from './summary.schemas.js';

const DAY_MS = 86_400_000;
const ACTIVITY_LIMIT = 10;
const PRICE_LIMIT = 10;
const CHANNEL_LIMIT = 10;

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
    // Lo que su rol no le deja ver en su pantalla tampoco se cuenta aquí.
    const can = (permission: PermissionKey) => viewer.permissions.has(permission);
    const failedTasks = can('ejecuciones.ver') ? await tx.backgroundTask.count({ where: { status: 'FAILED', updatedAt: { gte: failedSince } } }) : 0;
    const tasksRunning = can('ejecuciones.ver') ? await tx.backgroundTask.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } }) : 0;
    const unreadNotifications = can('avisos.ver') ? await tx.notification.count({ where: unread({ ...viewer, userId }) }) : 0;
    const channels = can('canales.ver') ? await this.channels(tx) : null;
    const prices = can('ofertas.ver') ? await priceChanges(tx, { since: todayIn(DEFAULT_TZ, start) }, { limit: PRICE_LIMIT }) : null;
    const oldRates = can('tasas.editar') ? (await staleRates(tx, viewer.tenantId, now)).length : 0;
    const pendingRecipes = can('estrategias.ver') ? await tx.sourceChannel.count({ where: { archivedAt: null, strategies: { some: PENDING_RECIPE } } }) : 0;
    // Las que ya tienen un producto sugerido: es lo que se confirma en Emparejar.
    const pendingMatches = can('ofertas.editar')
      ? await tx.offer.count({
          where: { archivedAt: null, itemType: 'PRODUCTO', matches: { some: { status: 'PENDIENTE', masterProduct: { archivedAt: null } }, none: { status: 'CONFIRMADO' } } },
        })
      : 0;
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
      { key: 'broken_channels', count: channels?.broken ?? 0, severity: 'error' as const },
      { key: 'pending_recipes', count: pendingRecipes, severity: 'warning' as const },
      { key: 'stale_rates', count: oldRates, severity: 'warning' as const },
      { key: 'pending_matches', count: pendingMatches, severity: 'info' as const },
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
      // Null: su rol no los puede ver.
      priceChanges: prices,
      channels,
      health: { tasksRunning, tasksFailed: failedTasks, plansRunning },
    };
  }

  /** Canales que se leen mal, primero los rotos, con su última lectura. */
  private async channels(tx: TenantTx) {
    const where = (health: 'ROTO' | 'DEGRADADO') => ({ archivedAt: null, status: { notIn: ['PAUSADO' as const, 'ARCHIVADO' as const] }, health });
    const [broken, degraded] = [await tx.sourceChannel.count({ where: where('ROTO') }), await tx.sourceChannel.count({ where: where('DEGRADADO') })];
    const read = (health: 'ROTO' | 'DEGRADADO', take: number) =>
      tx.sourceChannel.findMany({
        where: where(health),
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take,
        select: {
          id: true, name: true, health: true, competitor: { select: { id: true, name: true } },
          runs: { where: { status: { not: 'EN_CURSO' } }, orderBy: { startedAt: 'desc' }, take: 1, select: { id: true, status: true, endedAt: true, errors: true } },
        },
      });
    const worst = await read('ROTO', CHANNEL_LIMIT);
    const rows = [...worst, ...(await read('DEGRADADO', CHANNEL_LIMIT - worst.length))];
    const items = rows.map(({ runs: [run], ...channel }) => ({
      ...channel,
      // El primer motivo guardado: un texto nuestro, nunca el de la web.
      lastRun: run ? { id: run.id, status: run.status, endedAt: run.endedAt, reason: (run.errors as { message?: string }[])[0]?.message ?? null } : null,
    }));
    return { broken, degraded, items };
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
      ? await tx.actionProposal.findMany({ where: { id: { in: ids('ActionProposal') }, ...visibleProposals(viewer) }, select: { id: true, tool: true, summary: true, userId: true } })
      : [];
    for (const p of plans) out.set(`AgentPlan:${p.id}`, p.title);
    for (const g of goals) out.set(`AgentGoal:${g.id}`, g.title);
    for (const r of runs) out.set(`AgentRun:${r.id}`, r.goal.title);
    for (const p of proposals) out.set(`ActionProposal:${p.id}`, summaryFor(viewer, p));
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
