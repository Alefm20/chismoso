import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { DraftsService } from '../drafts/drafts.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { SendGuard, type SendBlockReason } from '../communications/send-guard.js';
import { DraftSnapshotService, SnapshotError, type DraftSnapshot } from '../communications/draft-snapshot.service.js';
import { withSendLock } from '../communications/send-lock.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { normalizeEmail } from '../communications/mail-contacts.service.js';
import { normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import type {
  CreateApprovalInput,
  VerifyApprovalInput,
  VerifyApprovalResult,
} from './approvals.schemas.js';
import { APPROVAL_TTL_HOURS } from './approvals.schemas.js';

// Normalización mínima para verify: solo finales de línea y espacio final.
// A diferencia de mailContentHash (laxa, para casar lo que Gmail reformatea
// en el sync), aquí cualquier otro cambio de contenido bloquea.
const strictText = (s: string) => s.replace(/\r\n?/g, '\n').trimEnd();

// Traducción explícita de la razón de SendGuard al enum de verify (el compilador
// avisa si aparece una razón nueva sin traducir).
const GUARD_TO_VERIFY_REASON: Record<SendBlockReason, NonNullable<VerifyApprovalResult['reason']>> = {
  kill_switch: 'kill_switch',
  no_valid_approval: 'no_valid_approval',
  approval_already_used: 'already_used',
  content_changed: 'content_changed',
  recipient_changed: 'recipient_changed',
  approval_outdated: 'approval_outdated',
  do_not_contact: 'do_not_contact',
  missing_unsubscribe_line: 'missing_unsubscribe_line',
  rate_limited_daily: 'rate_limited_daily',
  rate_limited_domain: 'rate_limited_domain',
  offer_outdated: 'offer_outdated',
  offer_closed: 'offer_closed',
  already_sent: 'already_sent',
  application_already_sent: 'application_already_sent',
  mail_account_not_connected: 'mail_account_not_connected',
};

// RULE-001: solo PERSON aprueba; un agente (plugin) nunca puede.
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly drafts: DraftsService,
    private readonly guard: SendGuard,
    private readonly snapshots: DraftSnapshotService,
  ) {}

  async create(input: CreateApprovalInput, client: ClientName) {
    if (client !== 'web') {
      throw new BadRequestException('only a person can approve a draft (RULE-001)');
    }

    const draft = await this.drafts.get(input.draftId);
    if (draft.status === 'SUPERSEDED') {
      throw new BadRequestException('cannot approve a superseded draft version');
    }

    // B2: con plantilla o adjunto se aprueba el render exacto (asunto, texto, plantilla@versión,
    // HTML+texto renderizados y sha256 del PDF); sin ellos, el hash de siempre.
    let snapshot: DraftSnapshot | null = null;
    try {
      snapshot = (await this.snapshots.build(draft)) ?? null;
    } catch (err) {
      if (err instanceof SnapshotError) throw new BadRequestException(`cannot approve: ${err.message}`);
      throw err;
    }
    // S10: la aprobación cubre la dirección del canal tal como está AHORA (normalizada) y la guarda.
    const approvedAddress = normalizeValue(draft.recipientChannel.value, 'EMAIL');
    const approval = await this.prisma.outreachApproval.create({
      data: {
        draftId: draft.id,
        approvedHash:
          snapshot?.approvalHash ??
          computeDraftHash({ body: draft.body, recipientChannelId: draft.recipientChannelId, attachments: draft.attachments, recipientAddress: approvedAddress }),
        approvedRecipient: draft.recipientChannelId,
        approvedAddress,
        approvedAttachments: snapshot ? (snapshot.approvedAttachments as unknown as Prisma.InputJsonValue) : draft.attachments,
        channel: input.channel,
        expiresAt: new Date(Date.now() + APPROVAL_TTL_HOURS * 60 * 60 * 1000),
      },
    });

    await this.prisma.outreachDraft.update({
      where: { id: draft.id },
      data: { status: 'APPROVED' },
    });

    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'approval.created',
      entityType: 'OutreachApproval',
      entityId: approval.id,
      after: { draftId: draft.id, channel: input.channel },
    });

    return approval;
  }

  async reject(id: string, client: ClientName) {
    const approval = await this.prisma.outreachApproval.findUnique({ where: { id } });
    if (!approval) throw new NotFoundException('approval not found');

    // Rechazar invalida la Approval misma, no solo el estado del draft: si
    // no se consume aquí, el hash sigue coincidiendo y RULE-011 la volvería
    // a aceptar en un envío posterior.
    await this.prisma.outreachApproval.update({
      where: { id: approval.id },
      data: { usedAt: new Date() },
    });

    await this.prisma.outreachDraft.update({
      where: { id: approval.draftId },
      data: { status: 'REJECTED' },
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'approval.rejected',
      entityType: 'OutreachApproval',
      entityId: approval.id,
      after: { draftId: approval.draftId },
    });

    return approval;
  }

  // Hook de Gmail MCP. Misma validación que el envío backend
  // (SendGuard): aprobación sin usar, sin caducar, con approvedHash
  // === hash del draft ACTUAL y approvedRecipient === su canal. El draft se
  // identifica por destinatario normalizado + asunto y cuerpo comparados con
  // strictText (igualdad estricta, solo normaliza saltos de línea/espacios
  // finales), no por mailContentHash.
  async verify(input: VerifyApprovalInput, client: ClientName): Promise<VerifyApprovalResult> {
    const actorType = client === 'plugin' ? 'AGENT' : 'PERSON';
    const to = normalizeEmail(input.to);
    const consume = input.consume;
    if (!to) return this.blocked(client, consume, input.to.trim().toLowerCase(), null, 'invalid_recipient');
    // El draft tiene un único destinatario: cualquier copia es un añadido.
    if (input.cc?.length || input.bcc?.length) {
      return this.blocked(client, consume, to, null, 'extra_recipients');
    }
    // Como el envío backend (ATTACHMENTS_UNSUPPORTED): adjuntos no soportados.
    if (input.attachments?.length) return this.blocked(client, consume, to, null, 'attachments_unsupported');

    // Una sola normalización (la de la aprobación) para casar el destinatario y validar el hash.
    const toAddress = normalizeValue(input.to, 'EMAIL');
    const subject = strictText(input.subject);
    const body = strictText(input.body);
    const now = new Date();
    const candidates = await this.prisma.outreachDraft.findMany({
      where: {
        status: { not: 'SUPERSEDED' },
        recipientChannel: { type: 'EMAIL', value: { contains: to, mode: 'insensitive' } },
      },
      include: { recipientChannel: true, approvals: { orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    });
    const drafts = candidates
      .filter(
        (d) =>
          normalizeValue(d.recipientChannel.value, 'EMAIL') === toAddress &&
          strictText(d.subject) === subject &&
          strictText(d.body) === body,
      )
      .map((d) => {
        // S10: la aprobación vale solo para la dirección actual del canal (la de este envío).
        const current = computeDraftHash({
          body: d.body,
          recipientChannelId: d.recipientChannelId,
          attachments: d.attachments,
          recipientAddress: normalizeValue(d.recipientChannel.value, 'EMAIL'),
        });
        const matching = d.approvals.filter(
          (a) =>
            a.approvedHash === current &&
            a.approvedRecipient === d.recipientChannelId &&
            a.approvedAddress === normalizeValue(d.recipientChannel.value, 'EMAIL'),
        );
        return { draft: d, matching };
      });
    if (drafts.length === 0) return this.blocked(client, consume, to, null, 'no_matching_draft');

    for (const { draft, matching } of drafts) {
      if (draft.attachments.length > 0) continue;
      const valid = matching.find((a) => a.usedAt === null && a.expiresAt > now);
      if (!valid) continue;
      // Misma guardia que el envío backend (lista de no contactar, límites,
      // oferta, duplicado). Con consume=true gasta la aprobación de forma
      // atómica, y solo si todo pasó: un bloqueo la deja disponible.
      // Con consume=true, contar límites -> gastar la aprobación -> registrar el
      // intento va bajo el candado de envíos (como send() y la cola).
      const run = async (db?: Prisma.TransactionClient) => {
        const v = await this.guard.check({
          draftId: draft.id,
          approvalId: valid.id,
          consume: input.consume,
          requireMailAccount: false, // el MCP de Gmail envía con su propia cuenta
          db,
        });
        if (v.ok && input.consume) {
          await (db ?? this.prisma).communicationEvent.create({
            data: {
              draftId: draft.id,
              approvalId: valid.id,
              type: 'SEND_ATTEMPT',
              detail: { via: 'MCP', approvalId: valid.id, firstContact: v.firstContact, recipientDomain: v.recipientDomain },
            },
          });
        }
        return v;
      };
      const verdict = input.consume ? await withSendLock(this.prisma, (tx) => run(tx)) : await run();
      if (!verdict.ok) {
        return this.blocked(client, consume, to, draft.id, GUARD_TO_VERIFY_REASON[verdict.reason], verdict.retryAfter);
      }
      if (!input.consume) return { allowed: true, draftId: draft.id, approvalId: valid.id };

      await this.audit.record({
        actorType,
        actorId: client,
        action: 'communication.mcp_send_authorized',
        entityType: 'OutreachDraft',
        entityId: draft.id,
        after: { approvalId: valid.id, to },
      });
      return { allowed: true, draftId: draft.id, approvalId: valid.id };
    }

    // Sin aprobación válida: se informa del motivo más concreto del draft
    // más reciente que casa.
    const { draft, matching } = drafts[0];
    const reason = draft.attachments.length > 0
      ? 'attachments_unsupported'
      : matching.some((a) => a.usedAt !== null)
      ? 'already_used'
      : matching.some((a) => a.expiresAt <= now)
        ? 'approval_expired'
        : 'no_valid_approval';
    return this.blocked(client, consume, to, draft.id, reason);
  }

  // RULE-012: el intento rechazado también se registra (si hay draft). Solo
  // con consume=true: un sondeo (consume=false) no es un intento de envío.
  private async blocked(
    client: ClientName,
    consume: boolean,
    to: string,
    draftId: string | null,
    reason: NonNullable<VerifyApprovalResult['reason']>,
    retryAfter?: Date,
  ): Promise<VerifyApprovalResult> {
    const base: VerifyApprovalResult = draftId ? { allowed: false, draftId, reason } : { allowed: false, reason };
    const result: VerifyApprovalResult = retryAfter ? { ...base, retryAfter: retryAfter.toISOString() } : base;
    if (!consume) return result;
    if (draftId) {
      await this.prisma.communicationEvent.create({
        data: { draftId, type: 'SEND_ATTEMPT', detail: { rejected: true, via: 'MCP', reason, ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}) } },
      });
    }
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'communication.mcp_send_blocked',
      entityType: draftId ? 'OutreachDraft' : 'MailAddress',
      entityId: draftId ?? (to || 'unknown'),
      after: { reason, to, ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}) },
    });
    return result;
  }
}
