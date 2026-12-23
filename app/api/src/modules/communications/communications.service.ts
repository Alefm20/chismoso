import { Injectable, HttpException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { SendBlockReason } from './send-guard.js';
import { SendExecutor } from './send-executor.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SendQueueService } from './send-queue.service.js';
import { DraftsService } from '../drafts/drafts.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { MailSendErrorCode } from './mail-sender.js';
import { overviewItem } from './overview.js';
import type { OverviewQuery } from './communications.schemas.js';

// 409: falta conectar/reconectar Gmail; 422: el draft no es enviable; 503: Gmail falló.
const SEND_ERROR_STATUS: Record<MailSendErrorCode, number> = {
  NO_ACCOUNT: 409,
  ACCOUNT_EXPIRED: 409,
  ACCOUNT_REVOKED: 409,
  INVALID_RECIPIENT: 422,
  ATTACHMENTS_UNSUPPORTED: 422,
  PROVIDER_ERROR: 503,
  PROVIDER_REJECTED: 502,
  OUTCOME_UNKNOWN: 502,
};

// Código HTTP de cada bloqueo de la guardia. 429: límite de envío (send() lo encola
// y responde 202; verify() sí lo devuelve); 409: oferta/duplicado/cuenta; 403: sin permiso.
const BLOCK_STATUS: Record<SendBlockReason, number> = {
  kill_switch: 403,
  no_valid_approval: 403,
  approval_already_used: 403,
  content_changed: 403,
  recipient_changed: 403,
  approval_outdated: 403,
  do_not_contact: 403,
  missing_unsubscribe_line: 409,
  rate_limited_daily: 429,
  rate_limited_domain: 429,
  offer_outdated: 409,
  offer_closed: 409,
  already_sent: 409,
  application_already_sent: 409,
  mail_account_not_connected: 409,
};

const BLOCK_MESSAGE: Record<SendBlockReason, string> = {
  kill_switch: 'the emergency stop is active: nothing is sent until the person lifts it',
  no_valid_approval: 'no valid approval for the current draft version (RULE-011)',
  approval_already_used: 'the approval was already used (RULE-011)',
  content_changed: 'the approval does not match the current draft content (RULE-002)',
  recipient_changed: 'the recipient address changed after approval: approve the draft again',
  approval_outdated: 'this approval predates address binding: approve the draft again',
  do_not_contact: 'the recipient is in the do-not-contact list',
  missing_unsubscribe_line: 'a first-contact email must end with the unsubscribe line; revise the draft',
  rate_limited_daily: 'daily first-contact limit reached',
  rate_limited_domain: 'a first contact to this domain was already sent recently',
  offer_outdated: 'the job offer is outdated (RULE-006)',
  offer_closed: 'the job offer is closed or duplicated',
  already_sent: 'an identical message to this recipient for this target was already sent',
  application_already_sent: 'this application was already sent by email: further messages go as follow-ups',
  mail_account_not_connected: 'the mail account is not connected',
};

// RULE-011: toda la verificación de autorización vive aquí, en el backend,
// en el momento exacto del envío. No basta con que exista una Approval en
// algún momento: tiene que coincidir con el draft tal como está AHORA.
@Injectable()
export class CommunicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly drafts: DraftsService,
    private readonly executor: SendExecutor,
    private readonly queue: SendQueueService,
    private readonly notifications: NotificationsService,
  ) {}

  async send(draftId: string, client: ClientName, res?: { status(code: number): unknown }) {
    const draft = await this.drafts.get(draftId);
    const actorType = client === 'plugin' ? 'AGENT' : 'PERSON';

    // AC12: toda la revalidación (aprobación, hash, lista de no contactar,
    // límites, oferta, duplicado, cuenta) vive en SendGuard; la aprobación se
    // gasta ahí, de forma atómica y bajo el candado de envíos, solo si todo pasó.
    const actor = { type: actorType, id: client } as const;
    const outcome = await this.executor.run(draft.id, { actor });

    if (outcome.kind === 'blocked') {
      const { reason, retryAfter, accountCode, approvalId } = outcome.verdict;
      await this.prisma.communicationEvent.create({
        data: {
          draftId: draft.id,
          type: 'SEND_ATTEMPT',
          detail: { rejected: true, reason, ...(retryAfter ? { retryAfter: retryAfter.toISOString() } : {}) },
        },
      });
      await this.audit.record({
        actorType,
        actorId: client,
        action: 'communication.send_rejected',
        entityType: 'OutreachDraft',
        entityId: draft.id,
        after: { reason, ...(retryAfter ? { retryAfter: retryAfter.toISOString() } : {}), ...(accountCode ? { code: accountCode } : {}) },
      });
      // AC5: superar un límite no falla: el envío queda en cola.
      if ((reason === 'rate_limited_daily' || reason === 'rate_limited_domain') && retryAfter && approvalId) {
        const queued = await this.queue.enqueueForLimit(draft.id, approvalId, retryAfter, reason, actor);
        res?.status(202);
        return { status: 'QUEUED' as const, queueId: queued.id, queuedUntil: queued.queuedUntil, reason: queued.reason };
      }
      const status = BLOCK_STATUS[reason];
      throw new HttpException(
        {
          statusCode: status,
          reason,
          message: BLOCK_MESSAGE[reason],
          ...(accountCode ? { code: accountCode } : {}),
          ...(retryAfter ? { retryAfter: retryAfter.toISOString() } : {}),
        },
        status,
      );
    }

    if (outcome.kind === 'failed') {
      // Error transitorio del proveedor: la aprobación ya se gastó, pero el
      // correo no se pierde; se reintenta desde la cola con la misma aprobación.
      if (outcome.transient) {
        const queued = await this.queue.enqueueRetry(draft.id, outcome.approvalId, outcome.message, actor);
        res?.status(202);
        return { status: 'QUEUED' as const, queueId: queued.id, queuedUntil: queued.queuedUntil, reason: queued.reason };
      }
      // RULE-012: el fallo definitivo queda registrado como ERROR (lo hizo el executor).
      throw new HttpException(
        { statusCode: SEND_ERROR_STATUS[outcome.code], code: outcome.code, message: outcome.message },
        SEND_ERROR_STATUS[outcome.code],
      );
    }

    if (outcome.kind === 'unknown') {
      // No se sabe si Gmail lo envió: no se reintenta ni se reencola (evita un doble envío).
      // La persona lo resuelve con POST /communications/attempts/:id/resolve.
      await this.notifications.notify({
        kind: 'SEND_QUEUE',
        severity: 'CRITICAL',
        title: 'Correo: resultado desconocido',
        body: 'No sabemos si el correo salió (' + outcome.message + '). Comprueba en Gmail si salió y márcalo; no se reintentará solo.',
        entityType: 'OutreachDraft',
        entityId: draft.id,
        dedupeKey: `send-unknown:${outcome.attemptId}`,
      });
      throw new HttpException(
        {
          statusCode: 502,
          reason: 'send_outcome_unknown',
          attemptId: outcome.attemptId,
          message: `could not confirm whether the email was sent (${outcome.message}); check Gmail before sending again`,
        },
        502,
      );
    }

    await this.queue.markSentIfQueued(draft.id);
    return outcome.event;
  }

  // Lectura para el asistente: borradores vigentes (sin versiones sustituidas ni descartados) con su estado de
  // envío real. El filtro por entrega se aplica tras calcularla, sobre los 300 más recientes.
  async overview(query: OverviewQuery) {
    const rows = await this.prisma.outreachDraft.findMany({
      where: { status: { notIn: ['SUPERSEDED', 'REJECTED'] }, ...(query.companyTargetId ? { companyTargetId: query.companyTargetId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: {
        id: true,
        targetType: true,
        subject: true,
        status: true,
        version: true,
        createdAt: true,
        companyTargetId: true,
        jobOpportunityId: true,
        recipientChannel: { select: { value: true } },
        companyTarget: { select: { company: { select: { name: true } } } },
        jobOpportunity: { select: { title: true, company: { select: { name: true } } } },
        events: { where: { type: 'SENT' }, select: { type: true, occurredAt: true } },
        queuedSend: { select: { status: true, notBefore: true } },
      },
    });
    const items = rows.map(overviewItem).filter((i) => !query.delivery || i.delivery === query.delivery);
    return { items: items.slice(0, query.limit), total: items.length };
  }

  async listEvents(draftId: string) {
    return this.prisma.communicationEvent.findMany({
      where: { draftId },
      orderBy: { occurredAt: 'asc' },
    });
  }

  // ENT-015: tipos recibidos de fuera (p.ej. un webhook del proveedor o una
  // respuesta leída por Gmail MCP en modo lectura); este slice solo expone
  // el registro, no la integración que los produce.
  async recordEvent(
    draftId: string,
    type: 'DELIVERED' | 'BOUNCED' | 'REPLY_RECEIVED' | 'ERROR',
    detail?: Record<string, unknown>,
  ) {
    return this.prisma.communicationEvent.create({
      data: {
        draftId,
        type,
        detail: detail as Prisma.InputJsonValue | undefined,
      },
    });
  }
}
