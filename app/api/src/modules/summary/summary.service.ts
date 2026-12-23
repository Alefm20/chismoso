import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { ACTIVITY_ACTIONS } from './summary.schemas.js';

const DAY_MS = 86_400_000;
const ACTIVE_STAGES = [
  'PREPARING',
  'SENT',
  'IN_PROCESS',
  'INTERVIEW',
  'OFFER',
] as const;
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
    const previousStart = new Date(now.getTime() - 2 * period * DAY_MS);
    const failedSince = new Date(now.getTime() - 7 * DAY_MS);
    const { prisma } = this;

    const window = (
      field: 'occurredAt' | 'detectedAt',
      from: Date,
      to: Date,
    ) => ({
      [field]: { gte: from, lt: to },
    });
    const events = (type: 'SENT' | 'REPLY_RECEIVED', from: Date, to: Date) =>
      prisma.communicationEvent.count({
        where: { type, ...window('occurredAt', from, to) },
      });
    const opportunities = (from: Date, to: Date) =>
      prisma.jobOpportunity.count({
        where: {
          lifecycle: { not: 'DUPLICATE' },
          ...window('detectedAt', from, to),
        },
      });

    const [
      sent,
      sentPrev,
      replies,
      repliesPrev,
      newOpps,
      newOppsPrev,
      activeApplications,
      pendingDrafts,
      dueFollowUps,
      unread,
      failingSources,
      failedTasks,
      mailAccount,
      sourcesEnabled,
      tasksRunning,
      opportunitiesTotal,
      targetsTotal,
      applicationsTotal,
      resumes,
      sourcesTotal,
      auditRows,
    ] = await Promise.all([
      events('SENT', start, now),
      events('SENT', previousStart, start),
      events('REPLY_RECEIVED', start, now),
      events('REPLY_RECEIVED', previousStart, start),
      opportunities(start, now),
      opportunities(previousStart, start),
      prisma.application.count({
        where: { stage: { in: [...ACTIVE_STAGES] } },
      }),
      prisma.outreachDraft.count({ where: { status: 'PENDING_APPROVAL' } }),
      prisma.followUpAction.count({
        where: { status: 'PENDING', dueDate: { lte: now } },
      }),
      prisma.mailContact.aggregate({ _sum: { unreadCount: true } }),
      prisma.jobSource.count({
        where: { enabled: true, lastError: { not: null } },
      }),
      prisma.backgroundTask.count({
        where: { status: 'FAILED', updatedAt: { gte: failedSince } },
      }),
      prisma.mailAccount.findFirst({ select: { status: true } }),
      prisma.jobSource.count({ where: { enabled: true } }),
      prisma.backgroundTask.count({
        where: { status: { in: ['QUEUED', 'RUNNING'] } },
      }),
      prisma.jobOpportunity.count(),
      prisma.companyTarget.count(),
      prisma.application.count(),
      prisma.resumeDocument.count(),
      prisma.jobSource.count(),
      prisma.auditEvent.findMany({
        where: { action: { in: [...ACTIVITY_ACTIONS] } },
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

    const unreadReplies = unread._sum.unreadCount ?? 0;
    const mailProblem =
      mailAccount !== null && mailAccount.status !== 'CONNECTED';

    // Solo entran las que tienen algo pendiente, de más a menos urgente.
    const attention: AttentionItem[] = [
      {
        key: 'pending_drafts',
        count: pendingDrafts,
        severity: 'warning' as const,
      },
      {
        key: 'unread_replies',
        count: unreadReplies,
        severity: 'info' as const,
      },
      {
        key: 'due_follow_ups',
        count: dueFollowUps,
        severity: 'warning' as const,
      },
      {
        key: 'failing_sources',
        count: failingSources,
        severity: 'error' as const,
      },
      { key: 'failed_tasks', count: failedTasks, severity: 'error' as const },
      {
        key: 'mail_disconnected',
        count: mailProblem ? 1 : 0,
        severity: 'error' as const,
      },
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
      kpis: {
        emailsSent: { value: sent, previous: sentPrev },
        repliesReceived: { value: replies, previous: repliesPrev },
        newOpportunities: { value: newOpps, previous: newOppsPrev },
        // Sin histórico de etapas no hay periodo anterior comparable.
        activeApplications: { value: activeApplications, previous: null },
      },
      attention,
      activity,
      health: {
        sourcesEnabled,
        sourcesFailing: failingSources,
        tasksRunning,
        tasksFailed: failedTasks,
        mailAccount: mailAccount?.status ?? null,
      },
      // Para la guía de primeros pasos cuando todo está vacío.
      setup: {
        hasResume: resumes > 0,
        hasSources: sourcesTotal > 0,
        hasOpportunities: opportunitiesTotal > 0,
        hasCompanies: targetsTotal > 0,
        hasApplications: applicationsTotal > 0,
        hasMailAccount: mailAccount !== null,
      },
    };
  }

  // Nombre legible de la entidad de cada evento (una consulta por tipo).
  private async resolveSubjects(
    rows: { entityType: string; entityId: string }[],
  ): Promise<Map<string, string>> {
    const ids = (type: string) => [
      ...new Set(
        rows.filter((r) => r.entityType === type).map((r) => r.entityId),
      ),
    ];
    const out = new Map<string, string>();
    const set = (type: string, id: string, name: string | null | undefined) => {
      if (name) out.set(`${type}:${id}`, name);
    };
    const { prisma } = this;

    const [targets, companies, opps, apps, drafts, searches] =
      await Promise.all([
        ids('CompanyTarget').length
          ? prisma.companyTarget.findMany({
              where: { id: { in: ids('CompanyTarget') } },
              select: { id: true, company: { select: { name: true } } },
            })
          : [],
        ids('Company').length
          ? prisma.company.findMany({
              where: { id: { in: ids('Company') } },
              select: { id: true, name: true },
            })
          : [],
        ids('JobOpportunity').length
          ? prisma.jobOpportunity.findMany({
              where: { id: { in: ids('JobOpportunity') } },
              select: {
                id: true,
                title: true,
                company: { select: { name: true } },
              },
            })
          : [],
        ids('Application').length
          ? prisma.application.findMany({
              where: { id: { in: ids('Application') } },
              select: {
                id: true,
                jobOpportunity: {
                  select: { title: true, company: { select: { name: true } } },
                },
                companyTarget: {
                  select: { company: { select: { name: true } } },
                },
              },
            })
          : [],
        ids('OutreachDraft').length
          ? prisma.outreachDraft.findMany({
              where: { id: { in: ids('OutreachDraft') } },
              select: {
                id: true,
                recipientChannel: {
                  select: { company: { select: { name: true } } },
                },
              },
            })
          : [],
        ids('SearchDefinition').length
          ? prisma.searchDefinition.findMany({
              where: { id: { in: ids('SearchDefinition') } },
              select: { id: true, name: true },
            })
          : [],
      ]);

    for (const t of targets) set('CompanyTarget', t.id, t.company.name);
    for (const c of companies) set('Company', c.id, c.name);
    for (const o of opps)
      set('JobOpportunity', o.id, `${o.title} · ${o.company.name}`);
    for (const a of apps) {
      set(
        'Application',
        a.id,
        a.jobOpportunity
          ? `${a.jobOpportunity.title} · ${a.jobOpportunity.company.name}`
          : a.companyTarget?.company.name,
      );
    }
    for (const d of drafts)
      set('OutreachDraft', d.id, d.recipientChannel.company.name);
    for (const s of searches) set('SearchDefinition', s.id, s.name);
    return out;
  }
}

// Del `after` del evento solo se expone lo que ayuda a redactar la frase
// (etapa nueva, estado), nunca el JSON completo.
function pickDetail(after: unknown): string | null {
  if (!after || typeof after !== 'object') return null;
  const a = after as Record<string, unknown>;
  for (const key of ['stage', 'status']) {
    if (typeof a[key] === 'string') return a[key] as string;
  }
  return null;
}
