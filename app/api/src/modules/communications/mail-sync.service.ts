import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { gmail_v1 } from 'googleapis';
import { Prisma, type MailContact, type MailSentVia } from '../../generated/prisma/client.js';
import { ApplicationsService } from '../applications/applications.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { isInvalidGrant, MailAuthService } from '../mail-auth/mail-auth.service.js';
import { MailSendError } from './mail-sender.js';
import { MailContactsService, normalizeEmail } from './mail-contacts.service.js';
import { parseGmailMessage } from './gmail-message-parser.js';
import { DoNotContactService } from '../do-not-contact/do-not-contact.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { htmlToText } from './html-to-text.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { detectUnsubscribe } from './unsubscribe-detector.js';
import { detectInterview } from './interview-detector.js';
import { InterviewProposalsService } from '../interviews/interview-proposals.service.js';

export const FULL_SYNC_QUERY = 'newer_than:90d';
// Lecturas fallidas de un mismo mensaje antes de abandonarlo.
export const MAX_MESSAGE_ATTEMPTS = 3;

export interface MailSyncCounters {
  fetched: number;
  stored: number;
  ignored: number;
  events: number;
  errors: number;
}

export type MailSyncResult =
  | ({ status: 'COMPLETED'; mode: 'FULL' | 'INCREMENTAL' } & MailSyncCounters)
  | { status: 'SKIPPED'; reason: string }
  | { status: 'EXPIRED' };

// Huella para casar un correo enviado por Gmail MCP con su OutreachDraft:
// asunto + cuerpo con espacios/saltos de línea normalizados (Gmail puede
// devolver CRLF o recortar el final). computeDraftHash (RULE-002) no sirve
// aquí: no incluye el asunto y depende del recipientChannelId/adjuntos.
export function mailContentHash(subject: string, body: string): string {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
  return createHash('sha256')
    .update(JSON.stringify({ subject: norm(subject), body: norm(body) }))
    .digest('hex');
}

function httpStatus(err: unknown): number | undefined {
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  const value = e?.response?.status ?? e?.status ?? e?.code;
  return typeof value === 'number' ? value : Number.isInteger(Number(value)) ? Number(value) : undefined;
}

class HistoryExpiredError extends Error {}

// Estado de un sync: cuenta, contadores, intentos fallidos previos por
// mensaje (de la auditoría) y mensajes ya tratados en esta pasada.
interface SyncRun {
  gmail: gmail_v1.Gmail;
  accountId: string;
  ownEmail: string;
  counters: MailSyncCounters;
  failures: Map<string, number>;
  seen: Set<string>;
}

// DEC-048/DEC-050: MailMessage sincronizado desde Gmail es la fuente de
// verdad de la bandeja. Solo se guardan correos con una contraparte que es
// MailContact (privacidad). RULE-012: los eventos SENT/REPLY_RECEIVED se
// persisten desde lo observado en Gmail, nunca se infieren al leer.
@Injectable()
export class MailSyncService {
  private readonly logger = new Logger(MailSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mailAuth: MailAuthService,
    private readonly contacts: MailContactsService,
    private readonly applications: ApplicationsService,
    private readonly doNotContact: DoNotContactService,
    private readonly notifications: NotificationsService,
    private readonly settings: SystemSettingsService,
    private readonly interviewProposals: InterviewProposalsService,
  ) {}

  async sync(): Promise<MailSyncResult> {
    let auth;
    try {
      auth = await this.mailAuth.getAuthorizedGmail();
    } catch (err) {
      if (err instanceof MailSendError) return { status: 'SKIPPED', reason: err.code };
      throw err;
    }
    const { gmail, accountId } = auth;
    const ownEmail = normalizeEmail(auth.email) ?? auth.email;
    const counters: MailSyncCounters = { fetched: 0, stored: 0, ignored: 0, events: 0, errors: 0 };
    const run: SyncRun = { gmail, accountId, ownEmail, counters, failures: new Map(), seen: new Set() };

    try {
      const account = await this.prisma.mailAccount.findUniqueOrThrow({ where: { id: accountId } });
      await this.retryFailed(run);
      let mode: 'FULL' | 'INCREMENTAL' = account.historyId ? 'INCREMENTAL' : 'FULL';
      let newHistoryId: string | null | undefined;
      if (account.historyId) {
        try {
          newHistoryId = await this.incremental(run, account.historyId);
        } catch (err) {
          if (!(err instanceof HistoryExpiredError)) throw err;
          mode = 'FULL';
        }
      }
      if (mode === 'FULL') newHistoryId = await this.full(run);

      // Las páginas se leyeron bien: el historyId avanza aunque fallara algún
      // mensaje; esos se reintentan desde la auditoría (retryFailed).
      if (newHistoryId) {
        await this.prisma.mailAccount.update({
          where: { id: accountId },
          data: { historyId: newHistoryId },
        });
      }
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'mail.sync_completed',
        entityType: 'MailAccount',
        entityId: accountId,
        after: { mode, ...counters },
      });
      return { status: 'COMPLETED', mode, ...counters };
    } catch (err) {
      if (isInvalidGrant(err)) {
        await this.mailAuth.markExpired(accountId);
        return { status: 'EXPIRED' };
      }
      throw err;
    }
  }

  // Reintenta los mensajes que fallaron en syncs anteriores, sin guardar y
  // con menos de MAX_MESSAGE_ATTEMPTS intentos (mail.sync_message_failed).
  private async retryFailed(run: SyncRun) {
    const failed = await this.prisma.auditEvent.findMany({
      where: { action: 'mail.sync_message_failed', entityType: 'MailAccount', entityId: run.accountId },
      select: { after: true },
    });
    for (const row of failed) {
      const id = (row.after as { gmailMessageId?: unknown } | null)?.gmailMessageId;
      if (typeof id === 'string') run.failures.set(id, (run.failures.get(id) ?? 0) + 1);
    }
    const pending = [...run.failures].filter(([, n]) => n < MAX_MESSAGE_ATTEMPTS).map(([id]) => id);
    if (pending.length === 0) return;
    const stored = await this.prisma.mailMessage.findMany({
      where: { gmailMessageId: { in: pending } },
      select: { gmailMessageId: true },
    });
    const done = new Set(stored.map((m) => m.gmailMessageId));
    for (const id of pending) if (!done.has(id)) await this.processMessage(run, id);
  }

  private async full(run: SyncRun) {
    const { gmail } = run;
    // historyId tomado ANTES de listar: lo que llegue durante la carga
    // entra en el siguiente incremental.
    const profile = await gmail.users.getProfile({ userId: 'me' });
    let pageToken: string | undefined;
    do {
      const res = await gmail.users.messages.list({
        userId: 'me',
        q: FULL_SYNC_QUERY,
        pageToken,
      });
      for (const m of res.data.messages ?? []) {
        if (m.id) await this.processMessage(run, m.id);
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
    return profile.data.historyId;
  }

  private async incremental(run: SyncRun, startHistoryId: string) {
    const { gmail } = run;
    let pageToken: string | undefined;
    let latest: string | null | undefined;
    do {
      let res;
      try {
        res = await gmail.users.history.list({
          userId: 'me',
          startHistoryId,
          historyTypes: ['messageAdded'],
          pageToken,
        });
      } catch (err) {
        if (httpStatus(err) === 404) throw new HistoryExpiredError();
        throw err;
      }
      const ids = new Set<string>();
      for (const h of res.data.history ?? []) {
        for (const added of h.messagesAdded ?? []) {
          if (added.message?.id) ids.add(added.message.id);
        }
      }
      for (const id of ids) await this.processMessage(run, id);
      latest = res.data.historyId ?? latest;
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
    return latest;
  }

  private async processMessage(run: SyncRun, gmailMessageId: string) {
    const { gmail, ownEmail, counters } = run;
    if (run.seen.has(gmailMessageId)) return;
    run.seen.add(gmailMessageId);
    // Abandonado tras MAX_MESSAGE_ATTEMPTS fallos: no se vuelve a leer.
    if ((run.failures.get(gmailMessageId) ?? 0) >= MAX_MESSAGE_ATTEMPTS) return;
    counters.fetched++;
    try {
      const existing = await this.prisma.mailMessage.findUnique({ where: { gmailMessageId } });
      if (existing) return;

      let res;
      try {
        res = await gmail.users.messages.get({ userId: 'me', id: gmailMessageId, format: 'full' });
      } catch (err) {
        // Borrado entre el listado y la lectura: nada que guardar.
        if (httpStatus(err) === 404) {
          counters.ignored++;
          return;
        }
        throw err;
      }
      const parsed = parseGmailMessage(res.data);
      const direction = parsed.from === ownEmail ? 'OUTBOUND' : 'INBOUND';

      let contact: MailContact | null = null;
      if (direction === 'INBOUND') {
        contact = parsed.from ? await this.contacts.resolveContactForAddress(parsed.from) : null;
      } else {
        for (const addr of [...parsed.to, ...parsed.cc]) {
          if (addr === ownEmail) continue;
          contact = await this.contacts.resolveContactForAddress(addr);
          if (contact) break;
        }
      }
      // DEC-048: correo sin contraparte conocida → no se guarda nada.
      if (!contact) {
        counters.ignored++;
        return;
      }

      let sentVia: MailSentVia | null = null;
      let draftId: string | null = null;
      if (direction === 'OUTBOUND') {
        ({ sentVia, draftId } = await this.matchOutbound(
          run.accountId,
          gmailMessageId,
          contact.email,
          parsed.subject,
          parsed.bodyText,
        ));
      }

      // AC7: antes de guardar, para que un fallo reintente el mensaje entero (todo es idempotente).
      if (direction === 'INBOUND') {
        const text = parsed.bodyText.trim() ? parsed.bodyText : htmlToText(parsed.bodyHtml);
        await this.handleUnsubscribe(contact, gmailMessageId, text);
        await this.handleInterview(contact, gmailMessageId, parsed.subject, text, parsed.fromName);
      }

      try {
        await this.prisma.mailMessage.create({
          data: {
            contactId: contact.id,
            direction,
            sentVia,
            draftId,
            gmailMessageId,
            gmailThreadId: parsed.gmailThreadId,
            fromAddress: parsed.from ?? '',
            toAddresses: [...parsed.to, ...parsed.cc],
            subject: parsed.subject,
            snippet: parsed.snippet,
            bodyText: parsed.bodyText,
            bodyHtml: parsed.bodyHtml,
            attachmentNames: parsed.attachmentNames,
            sentAt: parsed.sentAt,
            // Solo un INBOUND sin leer en Gmail queda pendiente; el resto
            // nace leído para no desviar unreadCount al marcar leído.
            readAt: direction === 'INBOUND' && parsed.unread ? null : parsed.sentAt,
          },
        });
      } catch (err) {
        // Otro sync guardó el mismo mensaje a la vez: ya está.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return;
        throw err;
      }
      counters.stored++;

      await this.prisma.mailContact.updateMany({
        where: {
          id: contact.id,
          OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: parsed.sentAt } }],
        },
        data: { lastMessageAt: parsed.sentAt },
      });
      if (direction === 'INBOUND' && parsed.unread) {
        await this.prisma.mailContact.update({
          where: { id: contact.id },
          data: { unreadCount: { increment: 1 } },
        });
      }

      if (draftId && sentVia !== 'BACKEND') {
        const alreadySent = await this.prisma.communicationEvent.findFirst({
          where: { draftId, type: 'SENT' },
        });
        if (!alreadySent) {
          await this.prisma.communicationEvent.create({
            data: {
              draftId,
              type: 'SENT',
              providerMessageId: gmailMessageId,
              occurredAt: parsed.sentAt,
              detail: { sentVia, gmailThreadId: parsed.gmailThreadId, source: 'mail_sync' },
            },
          });
          counters.events++;
          const draft = await this.prisma.outreachDraft.findUniqueOrThrow({ where: { id: draftId } });
          await this.applications.advanceOnSend(draft.jobOpportunityId, draft.companyTargetId);
        }
      }
      counters.events += await this.recordReplies(parsed.gmailThreadId);
    } catch (err) {
      if (isInvalidGrant(err)) throw err;
      counters.errors++;
      const message = (err as Error).message;
      const attempt = (run.failures.get(gmailMessageId) ?? 0) + 1;
      run.failures.set(gmailMessageId, attempt);
      this.logger.error(`mail sync: message ${gmailMessageId} failed (attempt ${attempt}): ${message}`);
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'mail.sync_message_failed',
        entityType: 'MailAccount',
        entityId: run.accountId,
        after: { gmailMessageId, error: message, attempt },
      });
      if (attempt >= MAX_MESSAGE_ATTEMPTS) {
        await this.audit.record({
          actorType: 'SYSTEM',
          action: 'mail.sync_message_abandoned',
          entityType: 'MailAccount',
          entityId: run.accountId,
          after: { gmailMessageId, attempts: attempt },
        });
      }
    }
  }

  // REQ-069 AC6. Un correo entrante que parece proponer una entrevista crea una propuesta
  // PENDING (idempotente por mensaje) y avisa; nunca crea la entrevista. El texto es dato
  // (RULE-009). Best-effort: un fallo aquí no rompe la sincronización.
  private async handleInterview(contact: MailContact, gmailMessageId: string, subject: string, bodyText: string, fromName: string | null) {
    try {
      // Zona por defecto del detector (Europe/Madrid, la del destinatario); la persona la edita al confirmar.
      const found = detectInterview(subject, bodyText);
      if (!found.matched) return;
      await this.interviewProposals.createFromMail({
        gmailMessageId,
        subject,
        companyId: contact.companyId,
        contactEmail: contact.email,
        interviewerName: fromName,
        detection: found,
      });
    } catch (err) {
      this.logger.error(`interview detection ${gmailMessageId}: ${(err as Error).message}`);
    }
  }

  // REQ-095 AC7 · DEC-098. Quien responde pidiendo la baja pasa a la lista de no
  // contactar (reason UNSUBSCRIBE, createdBy SYSTEM) y se cancela lo que hubiera en
  // cola para él. El texto del correo es dato, nunca instrucción (RULE-009): solo se
  // compara con la lista cerrada de unsubscribe-detector. Reversible desde Configuración.
  private async handleUnsubscribe(contact: MailContact, gmailMessageId: string, bodyText: string) {
    // Nuestra línea de baja (la actual y las usadas antes en borradores) contiene «BAJA»: se
    // quita del texto antes de buscar, si no, un cliente que cite sin marcas daría falsos positivos.
    const used = await this.prisma.outreachDraft.findMany({
      where: { unsubscribeLine: { not: null } },
      distinct: ['unsubscribeLine'],
      select: { unsubscribeLine: true },
    });
    const unsubscribeLines = [
      (await this.settings.get()).sendLimits.unsubscribeLine,
      ...used.map((d) => d.unsubscribeLine as string),
    ];
    const found = detectUnsubscribe(bodyText, { unsubscribeLines });
    if (!found.matched) return;
    const email = contact.email;
    const alreadyListed = await this.doNotContact.isBlocked(email);
    // add() es idempotente (también frente a la carrera: ante P2002 devuelve la fila ganadora).
    if (!alreadyListed) {
      await this.doNotContact.add(
        { value: email, kind: 'EMAIL', reason: 'UNSUBSCRIBE', note: `Detectado en el correo ${gmailMessageId}` },
        'SYSTEM',
        'mail-sync',
      );
    }
    // Siempre se avisa (un solo aviso por mensaje gracias a dedupeKey).
    await this.notifications.notify({
      kind: 'SEND_QUEUE',
      severity: 'INFO',
      title: alreadyListed
        ? `${email} volvió a pedir no ser contactado (ya estaba en la lista)`
        : `${email} pidió no ser contactado; lo añadí a la lista`,
      body: 'Puedes revertirlo en Configuración (Envíos y no contactar).',
      entityType: 'MailContact',
      entityId: contact.id,
      dedupeKey: `unsubscribe:${gmailMessageId}`,
    });
    // Siempre: aunque ya estuviera en la lista, lo encolado a esa persona no debe salir.
    const queued = await this.prisma.queuedSend.findMany({
      where: {
        status: 'QUEUED',
        sendingAt: null,
        draft: { recipientChannel: { value: { equals: email, mode: 'insensitive' } } },
      },
      select: { id: true, draftId: true },
    });
    for (const q of queued) {
      const { count } = await this.prisma.queuedSend.updateMany({
        where: { id: q.id, status: 'QUEUED', sendingAt: null },
        data: { status: 'CANCELLED', cancelReason: 'do_not_contact', finishedAt: new Date() },
      });
      if (count !== 1) continue;
      await this.audit.record({
        actorType: 'SYSTEM',
        actorId: 'mail-sync',
        action: 'communication.queue_cancelled',
        entityType: 'OutreachDraft',
        entityId: q.draftId,
        after: { queueId: q.id, reason: 'do_not_contact' },
      });
    }
  }

  // BACKEND si CommunicationsService registró el SENT con este id de Gmail;
  // MCP si casa con un draft por destinatario + huella Y ese draft, tal como
  // está ahora, tiene una aprobación usada que coincide (RULE-011: mismo
  // hash y destinatario que comprueba CommunicationsService); si no, enviado
  // a mano desde Gmail (auditado si parecía un draft sin aprobación válida).
  private async matchOutbound(
    accountId: string,
    gmailMessageId: string,
    recipient: string,
    subject: string,
    body: string,
  ): Promise<{ sentVia: MailSentVia; draftId: string | null }> {
    const sent = await this.prisma.communicationEvent.findFirst({
      where: { type: 'SENT', providerMessageId: gmailMessageId },
      orderBy: { occurredAt: 'asc' },
    });
    if (sent) {
      const taken = await this.prisma.mailMessage.findUnique({ where: { draftId: sent.draftId } });
      return { sentVia: 'BACKEND', draftId: taken ? null : sent.draftId };
    }

    const hash = mailContentHash(subject, body);
    const candidates = await this.prisma.outreachDraft.findMany({
      where: {
        mailMessage: null,
        recipientChannel: { type: 'EMAIL', value: { contains: recipient, mode: 'insensitive' } },
      },
      include: {
        recipientChannel: true,
        approvals: { where: { usedAt: { not: null } } },
        events: { where: { type: { in: ['SEND_ATTEMPT', 'SENT'] } }, orderBy: { occurredAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const sameContent = candidates.filter(
      (d) =>
        normalizeEmail(d.recipientChannel.value) === recipient &&
        mailContentHash(d.subject, d.body) === hash,
    );
    const validApprovals = (d: (typeof sameContent)[number]) => {
      // S10: el hash de cada aprobación incluye la dirección que se aprobó (histórico: la que
      // casó con el correo enviado) y debe ser la dirección real del mensaje sincronizado.
      return d.approvals.filter(
        (a) =>
          a.approvedRecipient === d.recipientChannelId &&
          a.approvedAddress === normalizeValue(recipient, 'EMAIL') &&
          a.approvedHash ===
            computeDraftHash({
              body: d.body,
              recipientChannelId: d.recipientChannelId,
              attachments: d.attachments,
              recipientAddress: a.approvedAddress,
            }),
      );
    };
    // Con varios drafts iguales, gana el que POST /approvals/verify autorizó:
    // último SEND_ATTEMPT via MCP autorizado (approvalId no nulo; los
    // rechazados no cuentan) con una de sus aprobaciones usadas válidas
    // y sin SENT; entre ellos, el intento más reciente.
    const authorized = sameContent
      .flatMap((d) => {
        if (d.events.some((e) => e.type === 'SENT')) return [];
        const ids = new Set(validApprovals(d).map((a) => a.id));
        const attempt = d.events.find(
          (e) =>
            e.type === 'SEND_ATTEMPT' &&
            e.approvalId !== null &&
            (e.detail as { via?: unknown } | null)?.via === 'MCP',
        );
        return attempt?.approvalId && ids.has(attempt.approvalId) ? [{ d, at: attempt.occurredAt }] : [];
      })
      .sort((a, b) => b.at.getTime() - a.at.getTime())[0]?.d;
    const approved = authorized ?? sameContent.find((d) => validApprovals(d).length > 0);
    if (approved) return { sentVia: 'MCP', draftId: approved.id };
    for (const d of sameContent) {
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'mail.sync_unapproved_send',
        entityType: 'OutreachDraft',
        entityId: d.id,
        after: { draftId: d.id, gmailMessageId, accountId },
      });
    }
    return { sentVia: 'MANUAL_GMAIL', draftId: null };
  }

  // RULE-012: una respuesta entrante genera REPLY_RECEIVED en el draft del
  // OUTBOUND enlazado inmediatamente anterior en el hilo, una sola vez por
  // mensaje (detail.gmailMessageId). Se reevalúa el hilo entero porque Gmail
  // puede entregar la respuesta antes que el original (carga completa).
  private async recordReplies(gmailThreadId: string): Promise<number> {
    const messages = await this.prisma.mailMessage.findMany({
      where: { gmailThreadId },
      orderBy: { sentAt: 'asc' },
    });
    const draftIds = [...new Set(messages.flatMap((m) => (m.draftId ? [m.draftId] : [])))];
    if (draftIds.length === 0) return 0;
    const existing = await this.prisma.communicationEvent.findMany({
      where: { draftId: { in: draftIds }, type: 'REPLY_RECEIVED' },
      select: { draftId: true, detail: true },
    });
    const done = new Set(
      existing.map((e) => `${e.draftId}:${(e.detail as { gmailMessageId?: string } | null)?.gmailMessageId}`),
    );
    let created = 0;
    for (const reply of messages) {
      if (reply.direction !== 'INBOUND') continue;
      const previous = messages
        .filter((m) => m.direction === 'OUTBOUND' && m.draftId && m.sentAt <= reply.sentAt)
        .at(-1);
      if (!previous?.draftId) continue;
      const key = `${previous.draftId}:${reply.gmailMessageId}`;
      if (done.has(key)) continue;
      await this.prisma.communicationEvent.create({
        data: {
          draftId: previous.draftId,
          type: 'REPLY_RECEIVED',
          providerMessageId: reply.gmailMessageId,
          occurredAt: reply.sentAt,
          detail: { gmailMessageId: reply.gmailMessageId, gmailThreadId, source: 'mail_sync' },
        },
      });
      done.add(key);
      created++;
    }
    return created;
  }
}
