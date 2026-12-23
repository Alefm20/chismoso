import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { KnowledgeProjector } from './knowledge.projector.js';

// Contratos del ledger (DEC-067). El tipo dice qué cambió; el payload, qué
// entidad. El extractor es determinista: proyecta desde la fuente, nunca
// desde el texto del evento.
export const KNOWLEDGE_EVENT_TYPES = [
  'PROFILE_FACT_CHANGED',
  'PROFILE_DOCUMENT_CHANGED',
  'PROFILE_SKILLS_CHANGED',
  'PREFERENCES_CHANGED',
  'SEARCH_CHANGED',
  'SEARCH_RUN_FINISHED',
  'COMPANY_TARGET_CHANGED',
  'COMPANY_CHANGED',
  'OPPORTUNITY_CHANGED',
  'APPLICATION_CHANGED',
  'PLAN_CHANGED',
  'KNOWLEDGE_PROPOSED',
] as const;
export type KnowledgeEventType = (typeof KNOWLEDGE_EVENT_TYPES)[number];

export interface KnowledgeEventPayload {
  entityType: string;
  entityId: string;
  action?: string;
  auditEventId?: string;
}

// Qué auditorías alimentan el cerebro. El resto (correo, borradores,
// sesiones del asistente, el propio KnowledgeNode) no es conocimiento.
const AUDIT_MAP: Record<string, KnowledgeEventType> = {
  ProfessionalFact: 'PROFILE_FACT_CHANGED',
  ResumeDocument: 'PROFILE_DOCUMENT_CHANGED',
  CandidateSkill: 'PROFILE_SKILLS_CHANGED',
  Technology: 'PROFILE_SKILLS_CHANGED',
  JobPreference: 'PREFERENCES_CHANGED',
  SearchDefinition: 'SEARCH_CHANGED',
  CompanyTarget: 'COMPANY_TARGET_CHANGED',
  Company: 'COMPANY_CHANGED',
  JobOpportunity: 'OPPORTUNITY_CHANGED',
  Application: 'APPLICATION_CHANGED',
  AgentPlan: 'PLAN_CHANGED',
};

export const MAX_EVENT_ATTEMPTS = 5;
const BATCH = 200;

@Injectable()
export class KnowledgeLedger {
  private readonly logger = new Logger(KnowledgeLedger.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projector: KnowledgeProjector,
  ) {}

  /** Registra un evento. Idempotente por idempotencyKey (repetir no duplica). */
  async record(type: KnowledgeEventType, payload: KnowledgeEventPayload, idempotencyKey: string, occurredAt?: Date): Promise<number> {
    const res = await this.prisma.knowledgeEvent.createMany({
      data: [{ type, payload: payload as unknown as Prisma.InputJsonValue, idempotencyKey, ...(occurredAt ? { occurredAt } : {}) }],
      skipDuplicates: true,
    });
    return res.count; // 0 si ya estaba: el cursor relee con >=
  }

  // Cursor: el último evento ingerido de esa procedencia. Se relee desde ese
  // instante (>=) y la idempotencia descarta lo ya visto en el mismo segundo.
  private async cursor(prefix: string): Promise<Date> {
    const last = await this.prisma.knowledgeEvent.findFirst({
      where: { idempotencyKey: { startsWith: prefix } },
      orderBy: { occurredAt: 'desc' },
      select: { occurredAt: true },
    });
    return last?.occurredAt ?? new Date(0);
  }

  /** Lleva al ledger las auditorías nuevas que son conocimiento. */
  async ingestAudit(): Promise<number> {
    const since = await this.cursor('audit:');
    const events = await this.prisma.auditEvent.findMany({
      where: { occurredAt: { gte: since }, entityType: { in: Object.keys(AUDIT_MAP) } },
      orderBy: { occurredAt: 'asc' },
      take: BATCH,
    });
    let inserted = 0;
    for (const e of events) {
      inserted += await this.record(
        AUDIT_MAP[e.entityType],
        { entityType: e.entityType, entityId: e.entityId, action: e.action, auditEventId: e.id },
        `audit:${e.id}`,
        e.occurredAt,
      );
    }
    return inserted;
  }

  /** Las ejecuciones de búsqueda no se auditan: se leen al terminar. */
  async ingestRuns(): Promise<number> {
    const since = await this.cursor('run:');
    const runs = await this.prisma.discoveryRun.findMany({
      where: { finishedAt: { gte: since }, status: { not: 'RUNNING' } },
      orderBy: { finishedAt: 'asc' },
      take: BATCH,
      select: { id: true, status: true, finishedAt: true },
    });
    let inserted = 0;
    for (const r of runs) {
      inserted += await this.record(
        'SEARCH_RUN_FINISHED',
        { entityType: 'DiscoveryRun', entityId: r.id, action: r.status },
        `run:${r.id}:${r.status}`,
        r.finishedAt ?? new Date(),
      );
    }
    return inserted;
  }

  private async dispatch(type: string, p: KnowledgeEventPayload) {
    switch (type as KnowledgeEventType) {
      case 'PROFILE_FACT_CHANGED':
        return this.projector.projectFact(p.entityId);
      case 'PROFILE_DOCUMENT_CHANGED': {
        // Subir o sustituir un CV crea hechos en lote: se reproyectan todos.
        const facts = await this.prisma.professionalFact.findMany({ select: { id: true } });
        for (const f of facts) await this.projector.projectFact(f.id);
        return facts.length;
      }
      case 'PROFILE_SKILLS_CHANGED':
        return this.projector.projectSkills();
      case 'PREFERENCES_CHANGED':
        return this.projector.projectPreferences();
      case 'SEARCH_CHANGED':
        return this.projector.projectSearch(p.entityId);
      case 'SEARCH_RUN_FINISHED':
        return this.projector.projectRun(p.entityId);
      case 'COMPANY_TARGET_CHANGED':
        return this.projector.projectCompanyTarget(p.entityId);
      case 'COMPANY_CHANGED':
        return this.projector.refreshCompany(p.entityId);
      case 'OPPORTUNITY_CHANGED':
        return this.projector.projectOpportunity(p.entityId);
      case 'APPLICATION_CHANGED':
        return this.projector.projectApplication(p.entityId);
      case 'PLAN_CHANGED':
        return this.projector.projectPlan(p.entityId);
      case 'KNOWLEDGE_PROPOSED':
        return 0; // el nodo ya lo escribió KnowledgeService; queda la traza
      default:
        throw new Error(`tipo de evento desconocido: ${type}`);
    }
  }

  /** Procesa los eventos pendientes en orden. Un fallo no bloquea al resto. */
  async processPending(): Promise<{ processed: number; failed: number }> {
    const pending = await this.prisma.knowledgeEvent.findMany({
      where: { processedAt: null, attempts: { lt: MAX_EVENT_ATTEMPTS } },
      orderBy: { occurredAt: 'asc' },
      take: BATCH,
    });
    let processed = 0;
    let failed = 0;
    for (const ev of pending) {
      try {
        await this.dispatch(ev.type, ev.payload as unknown as KnowledgeEventPayload);
        await this.prisma.knowledgeEvent.update({
          where: { id: ev.id },
          data: { processedAt: new Date(), attempts: { increment: 1 }, error: null },
        });
        processed++;
      } catch (err) {
        failed++;
        const message = (err as Error).message.slice(0, 500);
        this.logger.warn(`evento ${ev.type} ${ev.id}: ${message}`);
        await this.prisma.knowledgeEvent.update({
          where: { id: ev.id },
          data: { attempts: { increment: 1 }, error: message },
        });
      }
    }
    return { processed, failed };
  }

  async tick() {
    const audit = await this.ingestAudit();
    const runs = await this.ingestRuns();
    const result = await this.processPending();
    return { ingested: audit + runs, ...result };
  }
}
