import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Who } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { KnowledgeProjector } from './knowledge.projector.js';

// Contratos del ledger (DEC-067). El tipo dice qué cambió; el payload, qué
// entidad. El extractor es determinista: proyecta desde la fuente, nunca
// desde el texto del evento.
export const KNOWLEDGE_EVENT_TYPES = ['PLAN_CHANGED', 'KNOWLEDGE_PROPOSED'] as const;
export type KnowledgeEventType = (typeof KNOWLEDGE_EVENT_TYPES)[number];

export interface KnowledgeEventPayload {
  entityType: string;
  entityId: string;
  action?: string;
  auditEventId?: string;
}

// Qué auditorías alimentan el cerebro. El resto (sesiones
// del asistente, el propio KnowledgeNode) no es conocimiento.
const AUDIT_MAP: Record<string, KnowledgeEventType> = {
  AgentPlan: 'PLAN_CHANGED',
};

export const MAX_EVENT_ATTEMPTS = 5;
const BATCH = 200;

@Injectable()
export class KnowledgeLedger {
  private readonly logger = new Logger(KnowledgeLedger.name);

  constructor(
    private readonly db: TenantDb,
    private readonly projector: KnowledgeProjector,
  ) {}

  /** Registra un evento. Idempotente por idempotencyKey (repetir no duplica). */
  async record(who: Who, type: KnowledgeEventType, payload: KnowledgeEventPayload, idempotencyKey: string, occurredAt?: Date): Promise<number> {
    const res = await this.db.run(who.tenantId, (tx) =>
      tx.knowledgeEvent.createMany({
        data: [{ type, payload: payload as unknown as Prisma.InputJsonValue, idempotencyKey, userId: who.userId, ...(occurredAt ? { occurredAt } : {}) }],
        skipDuplicates: true,
      }),
    );
    return res.count; // 0 si ya estaba: el cursor relee con >=
  }

  // Cursor: el último evento ingerido de esa procedencia. Se relee desde ese
  // instante (>=) y la idempotencia descarta lo ya visto en el mismo segundo.
  private async cursor(tenantId: string, prefix: string): Promise<Date> {
    const last = await this.db.run(tenantId, (tx) =>
      tx.knowledgeEvent.findFirst({
        where: { idempotencyKey: { startsWith: prefix } },
        orderBy: { occurredAt: 'desc' },
        select: { occurredAt: true },
      }),
    );
    return last?.occurredAt ?? new Date(0);
  }

  /** Lleva al ledger las auditorías nuevas de una empresa que son conocimiento. */
  async ingestAudit(tenantId: string): Promise<number> {
    const since = await this.cursor(tenantId, 'audit:');
    const events = await this.db.run(tenantId, (tx) =>
      tx.auditEvent.findMany({
        where: { occurredAt: { gte: since }, entityType: { in: Object.keys(AUDIT_MAP) } },
        orderBy: { occurredAt: 'asc' },
        take: BATCH,
      }),
    );
    let inserted = 0;
    for (const e of events) {
      inserted += await this.record(
        { tenantId: e.tenantId, userId: e.userId },
        AUDIT_MAP[e.entityType],
        { entityType: e.entityType, entityId: e.entityId, action: e.action, auditEventId: e.id },
        `audit:${e.id}`,
        e.occurredAt,
      );
    }
    return inserted;
  }

  private async dispatch(tenantId: string, type: string, p: KnowledgeEventPayload) {
    switch (type as KnowledgeEventType) {
      case 'PLAN_CHANGED':
        return this.projector.projectPlan(tenantId, p.entityId);
      case 'KNOWLEDGE_PROPOSED':
        return 0; // el nodo ya lo escribió KnowledgeService; queda la traza
      default:
        throw new Error(`tipo de evento desconocido: ${type}`);
    }
  }

  /** Procesa los eventos pendientes en orden. Un fallo no bloquea al resto. */
  async processPending(tenantId: string): Promise<{ processed: number; failed: number }> {
    const pending = await this.db.run(tenantId, (tx) =>
      tx.knowledgeEvent.findMany({
        where: { processedAt: null, attempts: { lt: MAX_EVENT_ATTEMPTS } },
        orderBy: { occurredAt: 'asc' },
        take: BATCH,
      }),
    );
    let processed = 0;
    let failed = 0;
    for (const ev of pending) {
      try {
        await this.dispatch(ev.tenantId, ev.type, ev.payload as unknown as KnowledgeEventPayload);
        await this.db.run(ev.tenantId, (tx) =>
          tx.knowledgeEvent.update({
            where: { id: ev.id },
            data: { processedAt: new Date(), attempts: { increment: 1 }, error: null },
          }),
        );
        processed++;
      } catch (err) {
        failed++;
        const message = (err as Error).message.slice(0, 500);
        this.logger.warn(`evento ${ev.type} ${ev.id}: ${message}`);
        await this.db.run(ev.tenantId, (tx) =>
          tx.knowledgeEvent.update({ where: { id: ev.id }, data: { attempts: { increment: 1 }, error: message } }),
        );
      }
    }
    return { processed, failed };
  }

  /** Una pasada por cada empresa activa; el fallo de una no detiene a las demás. */
  async tick() {
    const total = { ingested: 0, processed: 0, failed: 0 };
    for (const tenantId of await this.db.activeTenantIds()) {
      try {
        total.ingested += await this.ingestAudit(tenantId);
        const { processed, failed } = await this.processPending(tenantId);
        total.processed += processed;
        total.failed += failed;
      } catch (err) {
        this.logger.error(`cerebro de la empresa ${tenantId}: ${(err as Error).message}`);
      }
    }
    return total;
  }
}
