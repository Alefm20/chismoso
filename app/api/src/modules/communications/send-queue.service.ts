import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { QueuedSend, QueuedSendStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { nextSendTime, RECIPIENT_DEFAULT_TIMEZONE } from './business-hours.js';
import { SendExecutor, type SendActor } from './send-executor.js';
import type { SendBlockReason } from './send-guard.js';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// APUESTA pendiente de confirmar por la persona: una aprobación de un correo
// encolado NO caduca a las 24 h mientras siga en cola, con este tope desde que
// se encoló. Pasado el tope se cancela y se avisa para reaprobar. Un solo sitio.
export const QUEUE_APPROVAL_CAP_HOURS = 72;
// Envíos totales (el inmediato + reintentos) ante un error transitorio del proveedor.
export const MAX_SEND_ATTEMPTS = 3;
// Espera tras el fallo n (1-based). Con 3 intentos se usan los dos primeros.
export const RETRY_BACKOFF_MINUTES = [2, 10];
// Mientras el worker procesa una fila, se aparta de la cola este tiempo; si el
// proceso muere a medias, vuelve a estar disponible pasado el plazo.
const CLAIM_LEASE_MINUTES = 5;
const BATCH_SIZE = 20;

const SYSTEM_ACTOR: SendActor = { type: 'SYSTEM', id: 'send-queue' };

const BLOCK_TEXT: Record<SendBlockReason, string> = {
  kill_switch: 'la parada de emergencia está activa',
  no_valid_approval: 'la aprobación caducó o ya no es válida: vuelve a aprobar el borrador',
  approval_already_used: 'la aprobación ya se había usado',
  content_changed: 'el borrador cambió después de aprobarlo: vuelve a aprobarlo',
  recipient_changed: 'la dirección del destinatario cambió después de aprobar: vuelve a aprobarlo',
  approval_outdated: 'la aprobación es anterior al vínculo con la dirección: vuelve a aprobarlo',
  do_not_contact: 'el destinatario está en la lista de no contactar',
  missing_unsubscribe_line: 'al primer correo le falta la línea de baja: revisa el borrador y vuelve a aprobarlo',
  rate_limited_daily: 'límite diario de envíos',
  rate_limited_domain: 'límite por dominio',
  offer_outdated: 'la oferta está desactualizada',
  offer_closed: 'la oferta está cerrada o duplicada',
  already_sent: 'ya se envió un correo igual a este destinatario',
  application_already_sent: 'la candidatura ya se envió por correo: lo posterior va como seguimiento',
  mail_account_not_connected: 'la cuenta de correo no está conectada',
};

export interface QueuedView {
  id: string;
  draftId: string;
  status: QueuedSendStatus;
  notBefore: Date;
  queuedAt: Date;
  reason: string;
  attempts: number;
  cancelReason: string | null;
  lastError: string | null;
  subject: string;
  recipient: string;
  // Solo UNKNOWN_OUTCOME: intento a resolver con POST /communications/attempts/:id/resolve.
  attemptId: string | null;
}

export interface EnqueueResult {
  id: string;
  queuedUntil: Date;
  reason: string;
  // false: ya estaba en cola (idempotente).
  created: boolean;
}

export function formatQueuedTime(at: Date, timeZone: string = RECIPIENT_DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat('es-ES', { timeZone, dateStyle: 'full', timeStyle: 'short' }).format(at);
}

// REQ-095 AC5. Cola de envíos diferidos (tabla propia, no BackgroundTask: esa
// no guarda `notBefore` ni la aprobación y hace falta unicidad por borrador).
@Injectable()
export class SendQueueService {
  private readonly logger = new Logger(SendQueueService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly executor: SendExecutor,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
  ) {}

  // Aún no hay dato de zona por destinatario: la por defecto, configurable en
  // sendLimits.recipientDefaultTimezone (DEC-093; Europe/Madrid si no se tocó).
  private async recipientTimezone(): Promise<string> {
    return (await this.settings.get()).sendLimits.recipientDefaultTimezone ?? RECIPIENT_DEFAULT_TIMEZONE;
  }

  // ---------- Encolar ----------

  // El guard bloqueó por límite: el envío no falla, queda para la primera hora
  // permitida dentro del horario laboral del destinatario.
  async enqueueForLimit(
    draftId: string,
    approvalId: string,
    retryAfter: Date,
    reason: 'rate_limited_daily' | 'rate_limited_domain',
    actor: SendActor,
    now = new Date(),
  ): Promise<EnqueueResult> {
    const notBefore = nextSendTime(retryAfter > now ? retryAfter : now, await this.recipientTimezone());
    return this.enqueue({ draftId, approvalId, notBefore, reason, actor, now });
  }

  // Fallo transitorio del proveedor tras consumir la aprobación: no se pierde.
  async enqueueRetry(
    draftId: string,
    approvalId: string,
    message: string,
    actor: SendActor,
    now = new Date(),
  ): Promise<EnqueueResult> {
    const notBefore = new Date(now.getTime() + RETRY_BACKOFF_MINUTES[0] * MINUTE_MS);
    return this.enqueue({
      draftId,
      approvalId,
      notBefore,
      reason: 'provider_error',
      actor,
      now,
      retry: { attempts: 1, message },
    });
  }

  private async enqueue(p: {
    draftId: string;
    approvalId: string;
    notBefore: Date;
    reason: string;
    actor: SendActor;
    now: Date;
    retry?: { attempts: number; message: string };
  }): Promise<EnqueueResult> {
    const data = {
      approvalId: p.approvalId,
      notBefore: p.notBefore,
      reason: p.reason,
      queuedAt: p.now,
      attempts: p.retry?.attempts ?? 0,
      approvalConsumed: Boolean(p.retry),
      lastError: p.retry?.message ?? null,
      sendingAt: null,
      cancelReason: null,
      finishedAt: null,
    };
    let row: QueuedSend;
    let created = true;
    try {
      row = await this.prisma.queuedSend.create({ data: { draftId: p.draftId, status: 'QUEUED', ...data } });
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err;
      // Ya hay fila de este borrador: en cola -> idempotente; cancelada -> se reactiva.
      const revived = await this.prisma.queuedSend.updateMany({
        where: { draftId: p.draftId, status: 'CANCELLED' },
        data: { status: 'QUEUED', ...data },
      });
      row = await this.prisma.queuedSend.findUniqueOrThrow({ where: { draftId: p.draftId } });
      created = revived.count === 1;
    }
    if (created) {
      await this.audit.record({
        actorType: p.actor.type,
        actorId: p.actor.id,
        action: 'communication.queued',
        entityType: 'OutreachDraft',
        entityId: p.draftId,
        after: { queueId: row.id, reason: p.reason, notBefore: p.notBefore.toISOString(), approvalId: p.approvalId },
      });
      const tz = await this.recipientTimezone();
      await this.notifications.notify({
        kind: 'SEND_QUEUE',
        severity: 'INFO',
        title: `Correo en cola: sale el ${formatQueuedTime(p.notBefore, tz)}`,
        body:
          p.reason === 'provider_error'
            ? 'El proveedor de correo falló; se reintentará automáticamente.'
            : `Motivo: ${BLOCK_TEXT[p.reason as SendBlockReason] ?? p.reason}. Saldrá en el horario laboral del destinatario (${tz}).`,
        entityType: 'OutreachDraft',
        entityId: p.draftId,
        dedupeKey: `send-queue:queued:${row.id}:${p.now.getTime()}`,
      });
    }
    return { id: row.id, queuedUntil: row.notBefore, reason: row.reason, created };
  }

  // Un envío inmediato salió bien: si el borrador tenía fila en cola, se cierra.
  async markSentIfQueued(draftId: string) {
    await this.prisma.queuedSend.updateMany({
      where: { draftId, status: 'QUEUED' },
      data: { status: 'SENT', finishedAt: new Date() },
    });
  }

  // ---------- Web: listar y cancelar ----------

  async list(status: QueuedSendStatus | 'ALL' = 'QUEUED'): Promise<QueuedView[]> {
    const rows = await this.prisma.queuedSend.findMany({
      where: status === 'ALL' ? undefined : { status },
      orderBy: { notBefore: 'asc' },
      take: 200,
      include: { draft: { include: { recipientChannel: true } } },
    });
    const unknown = rows.filter((r) => r.status === 'UNKNOWN_OUTCOME').map((r) => r.draftId);
    const attempts = unknown.length
      ? await this.prisma.communicationEvent.findMany({
          where: { draftId: { in: unknown }, type: 'SEND_ATTEMPT', detail: { path: ['reserved'], equals: true } },
          orderBy: { occurredAt: 'desc' },
        })
      : [];
    return rows.map((r) => ({
      id: r.id,
      draftId: r.draftId,
      status: r.status,
      notBefore: r.notBefore,
      queuedAt: r.queuedAt,
      reason: r.reason,
      attempts: r.attempts,
      cancelReason: r.cancelReason,
      lastError: r.lastError,
      subject: r.draft.subject,
      recipient: r.draft.recipientChannel.value,
      attemptId: attempts.find((a) => a.draftId === r.draftId)?.id ?? null,
    }));
  }

  async cancelByPerson(id: string, client: ClientName) {
    if (client !== 'web') {
      await this.audit.record({
        actorType: 'AGENT',
        actorId: client,
        action: 'communication.queue_cancel_denied',
        entityType: 'QueuedSend',
        entityId: id,
      });
      throw new ForbiddenException('only the person cancels a queued send');
    }
    const row = await this.prisma.queuedSend.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('queued send not found');
    const { count } = await this.prisma.queuedSend.updateMany({
      where: { id, status: 'QUEUED' },
      data: { status: 'CANCELLED', cancelReason: 'cancelled_by_person', finishedAt: new Date() },
    });
    if (count !== 1) throw new ConflictException(`the queued send is already ${row.status}`);
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'communication.queue_cancelled',
      entityType: 'OutreachDraft',
      entityId: row.draftId,
      after: { queueId: id, reason: 'cancelled_by_person' },
    });
    return { id, status: 'CANCELLED' as const };
  }

  // ---------- Worker ----------

  // Intentos sin resultado: se buscan en Enviados (Message-ID). Si aparecen → SENT
  // (el executor cierra también la fila) y se avisa; si no, siguen desconocidos.
  async reconcilePending(now = new Date()) {
    const ids = await this.executor.pendingAttempts(now);
    let reconciled = 0;
    for (const id of ids) {
      try {
        const r = await this.executor.reconcileAttempt(id);
        if (r === 'sent' || r === 'late_sent') reconciled += 1;
        if (r === 'late_sent') {
          // Salió aunque la persona dijo «no enviado»: ahora cuenta y el guard lo ve como duplicado.
          await this.notifications.notify({
            kind: 'SEND_QUEUE',
            severity: 'WARNING',
            title: 'Un correo marcado como no enviado sí salió',
            body: 'Apareció en Enviados de Gmail; se registró como enviado y cuenta para los límites.',
            entityType: 'OutreachDraft',
            entityId: (await this.executor.draftIdOfAttempt(id)) ?? undefined,
            dedupeKey: `send-late:${id}`,
          });
        }
      } catch (err) {
        this.logger.error(`reconcile ${id}: ${(err as Error).message}`);
      }
    }
    return { reconciled, checked: ids.length };
  }

  async processDue(now = new Date()) {
    const result = { sent: 0, requeued: 0, cancelled: 0, retried: 0, unknown: 0, skipped: 0 };
    // AC14: con la parada ni se lee el lote (las retenidas no consumen plazas ni vueltas); el guard
    // sigue bloqueando por si la parada llega justo después de esta comprobación.
    if ((await this.settings.get()).killSwitch) return result;
    const due = await this.prisma.queuedSend.findMany({
      where: { status: 'QUEUED', notBefore: { lte: now } },
      orderBy: { notBefore: 'asc' },
      take: BATCH_SIZE,
    });
    for (const row of due) {
      // Reclamo atómico: otro proceso worker no toma la misma fila.
      const claim = await this.prisma.queuedSend.updateMany({
        where: { id: row.id, status: 'QUEUED', notBefore: row.notBefore },
        data: { notBefore: new Date(now.getTime() + CLAIM_LEASE_MINUTES * MINUTE_MS) },
      });
      if (claim.count !== 1) {
        result.skipped += 1;
        continue;
      }
      try {
        // Quedó «enviando» sin resultado (el proceso murió tras llamar a Gmail): nunca se reenvía.
        result[row.sendingAt ? await this.markUnknown(row, now, 'el proceso se interrumpió mientras se enviaba') : await this.processOne(row, now)] += 1;
      } catch (err) {
        this.logger.error(`send queue ${row.id}: ${(err as Error).message}`);
      }
    }
    return result;
  }

  private async notifySent(row: QueuedSend) {
    await this.notifications.notify({
      kind: 'SEND_QUEUE',
      severity: 'INFO',
      title: 'Correo enviado',
      body: 'Salió el correo que estaba en cola.',
      entityType: 'OutreachDraft',
      entityId: row.draftId,
      dedupeKey: `send-queue:sent:${row.id}:${row.queuedAt.getTime()}`,
    });
  }

  private async markUnknown(row: QueuedSend, now: Date, why: string): Promise<'unknown'> {
    await this.prisma.queuedSend.updateMany({
      where: { id: row.id, status: 'QUEUED' },
      data: { status: 'UNKNOWN_OUTCOME', finishedAt: now, lastError: why },
    });
    await this.audit.record({
      actorType: 'SYSTEM',
      actorId: SYSTEM_ACTOR.id,
      action: 'communication.queue_outcome_unknown',
      entityType: 'OutreachDraft',
      entityId: row.draftId,
      after: { queueId: row.id, message: why },
    });
    await this.notifications.notify({
      kind: 'SEND_QUEUE',
      severity: 'CRITICAL',
      title: 'Correo en cola: resultado desconocido',
      body: `No sabemos si salió (${why}). Comprueba en Gmail si salió y márcalo como enviado o no enviado; no se reintentará solo.`,
      entityType: 'OutreachDraft',
      entityId: row.draftId,
      dedupeKey: `send-queue:unknown:${row.id}:${row.queuedAt.getTime()}`,
    });
    return 'unknown';
  }

  private async processOne(row: QueuedSend, now: Date): Promise<'sent' | 'requeued' | 'cancelled' | 'retried' | 'unknown'> {
    const deadline = new Date(row.queuedAt.getTime() + QUEUE_APPROVAL_CAP_HOURS * HOUR_MS);
    // El tope de 72 h desde que se encoló vale también para los reintentos.
    if (row.approvalConsumed && now >= deadline) {
      await this.cancel(row, 'queue_cap_exceeded', `pasaron ${QUEUE_APPROVAL_CAP_HOURS} h en cola: vuelve a aprobar el borrador`, now);
      return 'cancelled';
    }
    // Antes de cualquier reintento: ¿el intento anterior llegó a salir? (Message-ID en Enviados)
    if (row.approvalConsumed && (await this.executor.reconcileLatest(row.draftId))) {
      await this.prisma.queuedSend.updateMany({ where: { id: row.id }, data: { status: 'SENT', finishedAt: now, sendingAt: null } });
      await this.notifySent(row);
      return 'sent';
    }
    const outcome = await this.executor.run(row.draftId, {
      actor: SYSTEM_ACTOR,
      approvalId: row.approvalId,
      expiryGraceUntil: row.approvalConsumed ? undefined : deadline,
      reuseConsumed: row.approvalConsumed,
      queueId: row.id,
      now,
    });

    if (outcome.kind === 'sent') {
      await this.prisma.queuedSend.updateMany({
        where: { id: row.id },
        data: { status: 'SENT', finishedAt: now, lastError: null, sendingAt: null },
      });
      await this.notifySent(row);
      return 'sent';
    }

    if (outcome.kind === 'unknown') return this.markUnknown(row, now, outcome.message);

    if (outcome.kind === 'blocked') {
      const { reason, retryAfter } = outcome.verdict;
      // Parada de emergencia: la fila espera (sin cancelar ni gastar nada); si se
      // levanta a tiempo sale, y si no, caduca por el tope de la cola.
      if (reason === 'kill_switch') return 'requeued';
      if ((reason === 'rate_limited_daily' || reason === 'rate_limited_domain') && retryAfter) {
        const notBefore = nextSendTime(retryAfter > now ? retryAfter : now, await this.recipientTimezone());
        await this.prisma.queuedSend.updateMany({
          where: { id: row.id, status: 'QUEUED' },
          data: { notBefore, reason },
        });
        await this.audit.record({
          actorType: 'SYSTEM',
          actorId: SYSTEM_ACTOR.id,
          action: 'communication.requeued',
          entityType: 'OutreachDraft',
          entityId: row.draftId,
          after: { queueId: row.id, reason, notBefore: notBefore.toISOString() },
        });
        return 'requeued';
      }
      // La aprobación la gastó otro camino (p. ej. el MCP): ya salió por allí, no «caducó».
      if (!row.approvalConsumed && (reason === 'no_valid_approval' || reason === 'approval_already_used')) {
        // Solo si de verdad salió con esa aprobación: un SENT o una autorización MCP.
        const other = await this.prisma.communicationEvent.findFirst({
          where: {
            approvalId: row.approvalId,
            OR: [{ type: 'SENT' }, { type: 'SEND_ATTEMPT', detail: { path: ['via'], equals: 'MCP' } }],
          },
        });
        if (other) {
          await this.cancel(row, 'sent_via_other_path', 'la aprobación ya se usó: el correo se envió por otra vía', now);
          return 'cancelled';
        }
      }
      await this.cancel(row, reason, BLOCK_TEXT[reason], now);
      return 'cancelled';
    }

    // Fallo del proveedor: transitorio -> backoff; definitivo -> se cancela.
    const failures = row.attempts + 1;
    if (outcome.transient && failures < MAX_SEND_ATTEMPTS) {
      const notBefore = new Date(now.getTime() + RETRY_BACKOFF_MINUTES[failures - 1] * MINUTE_MS);
      await this.prisma.queuedSend.updateMany({
        where: { id: row.id, status: 'QUEUED' },
        data: { notBefore, attempts: failures, approvalConsumed: true, lastError: outcome.message, reason: 'provider_error', sendingAt: null },
      });
      await this.audit.record({
        actorType: 'SYSTEM',
        actorId: SYSTEM_ACTOR.id,
        action: 'communication.retry_scheduled',
        entityType: 'OutreachDraft',
        entityId: row.draftId,
        after: { queueId: row.id, attempt: failures, notBefore: notBefore.toISOString(), message: outcome.message },
      });
      return 'retried';
    }
    await this.cancel(
      row,
      outcome.transient ? 'retries_exhausted' : outcome.code,
      outcome.transient ? `el proveedor de correo siguió fallando tras ${MAX_SEND_ATTEMPTS} intentos` : `error definitivo (${outcome.code})`,
      now,
      outcome.message,
      failures,
    );
    return 'cancelled';
  }

  private async cancel(row: QueuedSend, reason: string, text: string, now: Date, lastError?: string, attempts?: number) {
    await this.prisma.queuedSend.updateMany({
      where: { id: row.id, status: 'QUEUED' },
      data: {
        status: 'CANCELLED',
        cancelReason: reason,
        finishedAt: now,
        sendingAt: null,
        ...(lastError ? { lastError } : {}),
        ...(attempts ? { attempts } : {}),
      },
    });
    await this.audit.record({
      actorType: 'SYSTEM',
      actorId: SYSTEM_ACTOR.id,
      action: 'communication.queue_cancelled',
      entityType: 'OutreachDraft',
      entityId: row.draftId,
      after: { queueId: row.id, reason },
    });
    await this.notifications.notify({
      kind: 'SEND_QUEUE',
      severity: 'WARNING',
      title: 'Correo en cola cancelado',
      body: `No se envió: ${text}.`,
      entityType: 'OutreachDraft',
      entityId: row.draftId,
      dedupeKey: `send-queue:cancelled:${row.id}:${row.queuedAt.getTime()}`,
    });
  }
}
