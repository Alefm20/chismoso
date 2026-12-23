import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CommunicationEvent } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { ApplicationsService } from '../applications/applications.service.js';
import { ApplicationPackageService } from '../applications/application-package.service.js';
import { SendGuard, type SendGuardResult } from './send-guard.js';
import { withSendLock } from './send-lock.js';
import { MAIL_SENDER, MailSendError, type MailSendErrorCode, type MailSender } from './mail-sender.js';

export interface SendActor {
  type: 'PERSON' | 'AGENT' | 'SYSTEM';
  id: string;
}

export type ExecuteOutcome =
  | { kind: 'sent'; event: CommunicationEvent; approvalId: string }
  | { kind: 'blocked'; verdict: Extract<SendGuardResult, { ok: false }> }
  | { kind: 'failed'; approvalId: string; code: MailSendErrorCode; message: string; transient: boolean }
  // Se llamó a Gmail y no se sabe si el correo salió (timeout, o falló el
  // registro del resultado). Nunca se reintenta solo: la persona lo comprueba.
  | { kind: 'unknown'; approvalId: string; attemptId: string; message: string };

export interface ExecuteOptions {
  actor: SendActor;
  // Cola: aprobación concreta, gracia de caducidad y reintento tras fallo.
  approvalId?: string;
  expiryGraceUntil?: Date;
  reuseConsumed?: boolean;
  // Fila de la cola que se está enviando: se marca `sendingAt` antes de llamar a Gmail.
  queueId?: string;
  // «Ahora» que ve el guard y tiempo máximo de espera a Gmail (los tests lo acortan).
  now?: Date;
  sendTimeoutMs?: number;
}

// Un intento sin resultado se concilia con Enviados solo pasado este mínimo (que no
// choque con el envío en curso) y durante esta ventana; después sigue desconocido
// hasta que la persona lo resuelva.
export const RECONCILE_MIN_AGE_MS = 60_000;
export const RECONCILE_WINDOW_MS = 10 * 60_000;
// Tras «no se envió» de la persona, el Message-ID se vigila este tiempo por si aparece en Enviados.
export const NOT_SENT_WATCH_MS = 7 * 24 * 3600_000;
// Una vigilancia (no enviado) se consulta como mucho una vez por este intervalo por intento.
export const WATCH_CHECK_INTERVAL_MS = 30 * 60_000;
const MESSAGE_ID_DOMAIN = 'findwork.local';

// Tiempo máximo que se espera la respuesta de Gmail, fuera de toda transacción.
export const SEND_TIMEOUT_MS = 30_000;

// Solo estos errores del proveedor son transitorios (se reintentan); cuenta
// revocada/caducada, destinatario inválido o adjuntos no se arreglan solos.
export function isTransientSendError(code: MailSendErrorCode): boolean {
  return code === 'PROVIDER_ERROR';
}

// «Pasar el guard completo -> consumir -> enviar -> registrar» bajo el candado
// de envíos. Lo usan send() (inmediato) y el worker de la cola; los bloqueos
// los registra quien llama (cada uno decide si encola, cancela o responde).
@Injectable()
export class SendExecutor {
  private readonly logger = new Logger(SendExecutor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly guard: SendGuard,
    private readonly audit: AuditService,
    private readonly applications: ApplicationsService,
    @Inject(MAIL_SENDER) private readonly mailSender: MailSender,
    // B2: evidencia del intento de candidatura tras el envío. Opcional (tests antiguos).
    private readonly packages?: ApplicationPackageService,
  ) {}

  async run(draftId: string, opts: ExecuteOptions): Promise<ExecuteOutcome> {
    // Tx 1 (corta, bajo el candado): guard completo con consumo + reserva del
    // intento. La reserva cuenta ya para los límites, así que la carrera sigue
    // cerrada aunque Gmail tarde; Gmail se llama después, fuera de la transacción.
    const messageId = `${randomUUID()}@${MESSAGE_ID_DOMAIN}`;
    const reserved = await withSendLock(this.prisma, async (tx) => {
      const verdict = await this.guard.check({
        draftId,
        approvalId: opts.approvalId,
        consume: true,
        requireMailAccount: this.mailSender.requiresAccount === true,
        db: tx,
        now: opts.now,
        expiryGraceUntil: opts.expiryGraceUntil,
        reuseConsumed: opts.reuseConsumed,
      });
      if (!verdict.ok) return { kind: 'blocked' as const, verdict };
      const draft = await tx.outreachDraft.findUniqueOrThrow({ where: { id: draftId } });
      const attempt = await tx.communicationEvent.create({
        data: {
          draftId,
          approvalId: verdict.approvalId,
          type: 'SEND_ATTEMPT',
          detail: { reserved: true, messageId, firstContact: verdict.firstContact, recipientDomain: verdict.recipientDomain },
        },
      });
      if (opts.queueId) {
        await tx.queuedSend.updateMany({ where: { id: opts.queueId }, data: { sendingAt: new Date() } });
      }
      return { kind: 'go' as const, verdict, draft, attemptId: attempt.id };
    });
    if (reserved.kind === 'blocked') return reserved;
    const { verdict, draft, attemptId } = reserved;
    const { approvalId } = verdict;
    const detail = { messageId, firstContact: verdict.firstContact, recipientDomain: verdict.recipientDomain };

    // Gmail, sin transacción y con tiempo máximo real (AbortSignal al cliente).
    // Sin respuesta, o error ambiguo = desconocido: nunca se reintenta solo.
    const timeoutMs = opts.sendTimeoutMs ?? SEND_TIMEOUT_MS;
    const controller = new AbortController();
    let result: Awaited<ReturnType<MailSender['send']>> | undefined;
    let failure: { code: MailSendErrorCode; message: string } | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new SendTimeoutError());
        }, timeoutMs);
      });
      result = await Promise.race([
        this.mailSender.send({
          recipientChannelId: draft.recipientChannelId,
          recipientAddress: verdict.recipientEmail,
          subject: draft.subject,
          // Con plantilla/adjunto sale lo re-renderizado y verificado por el guard
          // (el hash aprobado lo cubre); si no, el borrador tal cual.
          body: verdict.snapshot?.mail.body ?? draft.body,
          attachments: verdict.snapshot?.mail.attachments ?? draft.attachments,
          html: verdict.snapshot?.mail.html,
          mimeAttachments: verdict.snapshot?.mail.mimeAttachments,
          messageId,
          signal: controller.signal,
          timeoutMs,
        }),
        timeout,
      ]);
    } catch (err) {
      if (err instanceof SendTimeoutError) return this.unknown(draftId, approvalId, attemptId, opts, 'Gmail no respondió a tiempo');
      // Lo que no es un error clasificado se trata como desconocido (peor caso: no reenviar).
      const code: MailSendErrorCode = err instanceof MailSendError ? err.code : 'OUTCOME_UNKNOWN';
      if (code === 'OUTCOME_UNKNOWN') return this.unknown(draftId, approvalId, attemptId, opts, (err as Error).message);
      failure = { code, message: (err as Error).message };
    } finally {
      clearTimeout(timer);
    }

    // Tx 2 (corta): resultado. Si falla tras aceptar Gmail, queda desconocido.
    let event: CommunicationEvent | undefined;
    try {
      if (failure) {
        // RULE-012: el fallo queda registrado como ERROR y la reserva se libera.
        await this.prisma.$transaction(async (tx) => {
          await tx.communicationEvent.update({ where: { id: attemptId }, data: { detail: { ...detail, reserved: false } } });
          await tx.communicationEvent.create({
            data: { draftId, approvalId, type: 'ERROR', detail: { code: failure.code, message: failure.message } },
          });
        });
      } else {
        event = await this.prisma.$transaction(async (tx) => {
          await tx.communicationEvent.update({ where: { id: attemptId }, data: { detail: { ...detail, reserved: false } } });
          return tx.communicationEvent.create({
            data: {
              draftId,
              approvalId,
              type: 'SENT',
              providerMessageId: result!.providerMessageId,
              // firstContact/recipientDomain: así la guardia cuenta los límites (DEC-092).
              detail: { ...detail, ...(result!.threadId ? { threadId: result!.threadId } : {}) },
            },
          });
        });
      }
    } catch (err) {
      return this.unknown(draftId, approvalId, attemptId, opts, `no se pudo registrar el resultado: ${(err as Error).message}`);
    }

    // Ya registrado: que falle la auditoría o el avance de la candidatura no
    // convierte un envío conocido en «desconocido».
    if (event) {
      await this.afterSent(draftId, approvalId, event.providerMessageId, opts.actor);
      return { kind: 'sent', event, approvalId };
    }
    const f = failure!;
    await this.safely(() =>
      this.audit.record({
        actorType: opts.actor.type,
        actorId: opts.actor.id,
        action: 'communication.send_failed',
        entityType: 'OutreachDraft',
        entityId: draftId,
        after: { approvalId, code: f.code, message: f.message },
      }),
    );
    return { kind: 'failed', approvalId, ...f, transient: isTransientSendError(f.code) };
  }

  private async safely(fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      this.logger.error(`post-send: ${(err as Error).message}`);
    }
  }

  private async afterSent(draftId: string, approvalId: string | null, providerMessageId: string | null, actor: SendActor) {
    await this.safely(() =>
      this.audit.record({
        actorType: actor.type,
        actorId: actor.id,
        action: 'communication.sent',
        entityType: 'OutreachDraft',
        entityId: draftId,
        after: { approvalId, providerMessageId },
      }),
    );
    const draft = await this.prisma.outreachDraft.findUniqueOrThrow({ where: { id: draftId } }).catch((err: Error) => {
      this.logger.error(`post-send: ${err.message}`);
      return null;
    });
    if (draft) {
      await this.safely(() => this.applications.advanceOnSend(draft.jobOpportunityId, draft.companyTargetId));
      // La empresa del correo ya está contactada. Solo avanza desde NEW/RESEARCHED: no reabre una descartada.
      const companyTargetId = draft.companyTargetId;
      if (companyTargetId) {
        await this.safely(async () => {
          const { count } = await this.prisma.companyTarget.updateMany({
            where: { id: companyTargetId, status: { in: ['NEW', 'RESEARCHED'] } },
            data: { status: 'CONTACTED' },
          });
          if (count > 0) {
            await this.audit.record({
              actorType: 'SYSTEM',
              action: 'company_target.contacted',
              entityType: 'CompanyTarget',
              entityId: companyTargetId,
              after: { status: 'CONTACTED', draftId },
            });
          }
        });
      }
    }
    // B2: la evidencia del intento EMAIL de la candidatura (gmailMessageId) solo existe si salió.
    if (providerMessageId) {
      await this.safely(() => this.packages?.recordEmailSentForDraft(draftId, providerMessageId) ?? Promise.resolve());
    }
  }

  // ---------- Conciliación y resolución de intentos sin resultado ----------

  // Intentos a conciliar: reserva retenida (resultado desconocido) en su ventana, y
  // los marcados «no enviado» por la persona que siguen en vigilancia (7 días).
  async pendingAttempts(now = new Date()): Promise<string[]> {
    const minAge = new Date(now.getTime() - RECONCILE_MIN_AGE_MS);
    const reserved = await this.prisma.communicationEvent.findMany({
      where: {
        type: 'SEND_ATTEMPT',
        detail: { path: ['reserved'], equals: true },
        occurredAt: { lte: minAge, gt: new Date(now.getTime() - RECONCILE_WINDOW_MS) },
      },
      orderBy: { occurredAt: 'asc' },
      take: 20,
    });
    // Prisma no compara cadenas dentro de un JSON: se filtra aquí. Las vigilancias
    // caducadas se apagan (watch=false) en esta pasada, así dejan de ocupar el lote.
    const watched = await this.prisma.communicationEvent.findMany({
      where: { type: 'SEND_ATTEMPT', detail: { path: ['watch'], equals: true } },
      orderBy: { occurredAt: 'asc' },
      take: 200,
    });
    for (const w of watched.filter((e) => !isWatching(e.detail, now))) {
      await this.prisma.communicationEvent.updateMany({
        where: { id: w.id, detail: { path: ['watch'], equals: true } },
        data: { detail: { ...((w.detail ?? {}) as Record<string, unknown>), watch: false } },
      });
    }
    // Vivas: solo las no consultadas en los últimos 30 min (las reservas retenidas siguen cada minuto).
    const live = watched
      .filter((w) => w.occurredAt <= minAge && isWatching(w.detail, now) && !checkedRecently(w.detail, now))
      .slice(0, 50);
    return [...new Set([...reserved, ...live].map((r) => r.id))];
  }

  async draftIdOfAttempt(attemptId: string): Promise<string | null> {
    return (await this.prisma.communicationEvent.findUnique({ where: { id: attemptId } }))?.draftId ?? null;
  }

  // Busca en Enviados el Message-ID del intento. Si aparece → SENT y cierra.
  // 'late_sent': apareció tras un «no enviado» de la persona (vigilancia de 7 días).
  async reconcileAttempt(attemptId: string): Promise<'sent' | 'late_sent' | 'not_found' | 'unavailable' | 'skipped'> {
    const attempt = await this.prisma.communicationEvent.findUnique({ where: { id: attemptId } });
    const detail = (attempt?.detail ?? {}) as Record<string, unknown>;
    if (!attempt || attempt.type !== 'SEND_ATTEMPT') return 'skipped';
    if (detail.reserved !== true && !isWatching(detail, new Date())) return 'skipped';
    const result = await this.reconcile(attempt, detail);
    // Vigilancia sin hallazgo: se anota la consulta para espaciar la siguiente.
    if (detail.reserved !== true && (result === 'not_found' || result === 'unavailable')) {
      await this.prisma.communicationEvent.updateMany({
        where: { id: attempt.id, detail: { path: ['watch'], equals: true } },
        data: { detail: { ...detail, watchCheckedAt: new Date().toISOString() } },
      });
    }
    return result;
  }

  // Antes de reintentar: ¿el último intento del borrador llegó a salir?
  async reconcileLatest(draftId: string): Promise<boolean> {
    if ((await this.prisma.communicationEvent.count({ where: { draftId, type: 'SENT' } })) > 0) return false;
    const attempt = await this.prisma.communicationEvent.findFirst({
      where: { draftId, type: 'SEND_ATTEMPT' },
      orderBy: { occurredAt: 'desc' },
    });
    const detail = (attempt?.detail ?? {}) as Record<string, unknown>;
    if (!attempt || typeof detail.messageId !== 'string') return false;
    return (await this.reconcile(attempt, detail)) === 'sent';
  }

  private async reconcile(
    attempt: CommunicationEvent,
    detail: Record<string, unknown>,
  ): Promise<'sent' | 'late_sent' | 'not_found' | 'unavailable' | 'skipped'> {
    const messageId = detail.messageId;
    if (typeof messageId !== 'string' || !this.mailSender.findSent) return 'unavailable';
    let found;
    try {
      found = await this.mailSender.findSent(messageId);
    } catch (err) {
      this.logger.warn(`reconcile ${attempt.id}: ${(err as Error).message}`);
      return 'unavailable';
    }
    if (!found) return 'not_found';
    const late = detail.watch === true;
    const recorded = await this.recordResolvedSend(attempt, detail, { providerMessageId: found.providerMessageId, threadId: found.threadId }, 'reconciled');
    if (!recorded) return 'skipped';
    await this.afterSent(attempt.draftId, attempt.approvalId, found.providerMessageId, { type: 'SYSTEM', id: 'send-reconciler' });
    await this.safely(() =>
      this.audit.record({
        actorType: 'SYSTEM',
        actorId: 'send-reconciler',
        action: late ? 'communication.late_sent_detected' : 'communication.send_reconciled',
        entityType: 'OutreachDraft',
        entityId: attempt.draftId,
        after: { attemptId: attempt.id, messageId, providerMessageId: found.providerMessageId },
      }),
    );
    return late ? 'late_sent' : 'sent';
  }

  // Libera la reserva (o la vigilancia) y registra el SENT; cierra la fila de la cola.
  // Con via='person' (resolve SENT) el SENT se crea SIN providerMessageId: la persona
  // confirma que salió pero no tenemos el id de Gmail. Idempotente: solo gana quien
  // libera la reserva y nunca se crea un segundo SENT con el mismo Message-ID.
  private async recordResolvedSend(
    attempt: CommunicationEvent,
    detail: Record<string, unknown>,
    sent: { providerMessageId?: string; threadId?: string },
    via: 'reconciled' | 'person',
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // Reserva o vigilancia retenidas: solo gana quien las libera. Un intento ya
      // liberado (fallo reintentable, conciliado antes de reintentar) no tiene marca:
      // basta la comprobación por Message-ID de abajo.
      const flag = detail.reserved === true ? 'reserved' : detail.watch === true ? 'watch' : null;
      if (flag) {
        const released = await tx.communicationEvent.updateMany({
          where: { id: attempt.id, detail: { path: [flag], equals: true } },
          data: { detail: { ...detail, reserved: false, watch: false } },
        });
        if (released.count !== 1) return false;
      }
      if (typeof detail.messageId === 'string') {
        const already = await tx.communicationEvent.count({
          where: { draftId: attempt.draftId, type: 'SENT', detail: { path: ['messageId'], equals: detail.messageId } },
        });
        if (already > 0) return false;
      }
      await tx.communicationEvent.create({
        data: {
          draftId: attempt.draftId,
          approvalId: attempt.approvalId,
          type: 'SENT',
          providerMessageId: sent.providerMessageId,
          detail: {
            firstContact: detail.firstContact === true,
            recipientDomain: String(detail.recipientDomain ?? ''),
            messageId: String(detail.messageId ?? ''),
            [via]: true,
            ...(sent.threadId ? { threadId: sent.threadId } : {}),
          },
        },
      });
      // SENT tardío (vigilancia): el borrador pudo re-encolarse tras «no enviado»; la fila
      // nueva no debe enviar otra vez y queda cancelada, no «enviada» por ella.
      await tx.queuedSend.updateMany({
        where: { draftId: attempt.draftId, status: { in: ['QUEUED', 'UNKNOWN_OUTCOME'] } },
        data:
          flag === 'watch'
            ? { status: 'CANCELLED', cancelReason: 'sent_via_other_path', finishedAt: new Date(), sendingAt: null }
            : { status: 'SENT', finishedAt: new Date(), sendingAt: null },
      });
      return true;
    });
  }

  // La persona decide qué pasó con un intento de resultado desconocido (solo web).
  async resolveAttempt(attemptId: string, outcome: 'SENT' | 'NOT_SENT', client: ClientName) {
    if (client !== 'web') {
      await this.audit.record({
        actorType: 'AGENT',
        actorId: client,
        action: 'communication.attempt_resolve_denied',
        entityType: 'CommunicationEvent',
        entityId: attemptId,
      });
      throw new ForbiddenException('only the person resolves an unknown send outcome');
    }
    const attempt = await this.prisma.communicationEvent.findUnique({ where: { id: attemptId } });
    if (!attempt || attempt.type !== 'SEND_ATTEMPT') throw new NotFoundException('send attempt not found');
    const detail = (attempt.detail ?? {}) as Record<string, unknown>;
    if (detail.reserved !== true) throw new ConflictException('the attempt is already resolved');

    if (outcome === 'SENT') {
      if (!(await this.recordResolvedSend(attempt, detail, {}, 'person'))) throw new ConflictException('the attempt is already resolved');
      await this.afterSent(attempt.draftId, attempt.approvalId, null, { type: 'PERSON', id: client });
    } else {
      // NOT_SENT: antes de liberar, Gmail tiene la última palabra. Si el correo
      // aparece, sí salió; si no se puede consultar, no se libera (503).
      if (typeof detail.messageId !== 'string' || !this.mailSender.findSent) {
        throw new HttpException({ statusCode: 503, reason: 'gmail_unavailable', message: 'cannot check Gmail to confirm the email was not sent' }, 503);
      }
      let found;
      try {
        found = await this.mailSender.findSent(detail.messageId);
      } catch (err) {
        this.logger.warn(`resolve ${attemptId}: ${(err as Error).message}`);
        throw new HttpException({ statusCode: 503, reason: 'gmail_unavailable', message: 'cannot check Gmail to confirm the email was not sent' }, 503);
      }
      if (found) {
        if (await this.recordResolvedSend(attempt, detail, { providerMessageId: found.providerMessageId, threadId: found.threadId }, 'reconciled')) {
          await this.afterSent(attempt.draftId, attempt.approvalId, found.providerMessageId, { type: 'PERSON', id: client });
        }
        await this.audit.record({
          actorType: 'PERSON',
          actorId: client,
          action: 'communication.attempt_resolved',
          entityType: 'OutreachDraft',
          entityId: attempt.draftId,
          after: { attemptId, outcome: 'NOT_SENT', actuallySent: true, providerMessageId: found.providerMessageId },
        });
        throw new ConflictException({ statusCode: 409, reason: 'actually_sent', message: 'the email was actually sent (found in Gmail Sent)' });
      }
      // Gmail confirma que no aparece: se libera la reserva (deja de contar) y el
      // Message-ID queda 7 días en vigilancia por si aparece tarde. Cierra la cola;
      // para volver a enviar hay que aprobar de nuevo (la aprobación ya se gastó).
      const released = await this.prisma.$transaction(async (tx) => {
        const r = await tx.communicationEvent.updateMany({
          where: { id: attempt.id, detail: { path: ['reserved'], equals: true } },
          data: { detail: { ...detail, reserved: false, watch: true, watchUntil: new Date(Date.now() + NOT_SENT_WATCH_MS).toISOString() } },
        });
        if (r.count !== 1) return false;
        await tx.queuedSend.updateMany({
          where: { draftId: attempt.draftId, status: { in: ['QUEUED', 'UNKNOWN_OUTCOME'] } },
          data: { status: 'CANCELLED', cancelReason: 'not_sent_confirmed', finishedAt: new Date(), sendingAt: null },
        });
        return true;
      });
      if (!released) throw new ConflictException('the attempt is already resolved');
    }
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'communication.attempt_resolved',
      entityType: 'OutreachDraft',
      entityId: attempt.draftId,
      after: { attemptId, outcome },
    });
    return { id: attemptId, outcome };
  }

  // La reserva (SEND_ATTEMPT reserved:true) se deja tal cual: sigue contando para
  // los límites y bloquea un reenvío igual (already_sent) hasta que la persona decida.
  private async unknown(draftId: string, approvalId: string, attemptId: string, opts: ExecuteOptions, message: string): Promise<ExecuteOutcome> {
    try {
      await this.audit.record({
        actorType: opts.actor.type,
        actorId: opts.actor.id,
        action: 'communication.send_outcome_unknown',
        entityType: 'OutreachDraft',
        entityId: draftId,
        after: { approvalId, attemptId, message },
      });
    } catch {
      // best-effort: el resultado desconocido no debe perderse por la auditoría
    }
    return { kind: 'unknown', approvalId, attemptId, message };
  }
}

class SendTimeoutError extends Error {}

function checkedRecently(detail: unknown, now: Date): boolean {
  const at = (detail as { watchCheckedAt?: string } | null)?.watchCheckedAt;
  return typeof at === 'string' && now.getTime() - new Date(at).getTime() < WATCH_CHECK_INTERVAL_MS;
}

function isWatching(detail: unknown, now: Date): boolean {
  const d = (detail ?? {}) as { watch?: boolean; watchUntil?: string };
  return d.watch === true && typeof d.watchUntil === 'string' && new Date(d.watchUntil) > now;
}
