import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { DoNotContactService } from '../do-not-contact/do-not-contact.service.js';
import { isEmailShape, normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { PUBLIC_MAIL_DOMAINS } from './mail-contacts.service.js';
import { STALE_AFTER_DAYS } from '../opportunities/opportunities.service.js';
import { zonedDayRange } from './zoned-day.js';
import { DELIVERED, isFirstContact } from './first-contact.js';
import { hasUnsubscribeLine } from './unsubscribe-line.js';
import { blockingApplicationSend } from './application-sent.js';
import { DraftSnapshotService, SnapshotError, type DraftSnapshot } from './draft-snapshot.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export type SendBlockReason =
  | 'kill_switch'
  | 'no_valid_approval'
  | 'approval_already_used'
  | 'content_changed'
  // B2 · S10: la dirección del canal ya no es la que se aprobó.
  | 'recipient_changed'
  // S10: aprobación anterior a que se guardara la dirección: hay que volver a aprobar.
  | 'approval_outdated'
  | 'do_not_contact'
  | 'missing_unsubscribe_line'
  | 'rate_limited_daily'
  | 'rate_limited_domain'
  | 'offer_outdated'
  | 'offer_closed'
  | 'already_sent'
  // B2 · S12: la candidatura ya se envió por correo; lo posterior va como seguimiento.
  | 'application_already_sent'
  | 'mail_account_not_connected';

export type SendGuardResult =
  | {
      ok: true;
      approvalId: string;
      // true: primer contacto (cuenta para los límites). Se guarda en el
      // evento del envío para poder contarlo después.
      firstContact: boolean;
      recipientEmail: string;
      recipientDomain: string;
      // Solo con plantilla/adjunto (B2): lo re-renderizado y verificado AHORA, que es
      // lo que debe salir. Sin él, el envío usa el borrador tal cual.
      snapshot?: DraftSnapshot;
    }
  | {
      ok: false;
      reason: SendBlockReason;
      // Aprobación vigente que casa con el borrador, si la había al bloquear
      // (la cola la reutiliza); no se gasta.
      approvalId?: string;
      // Hora más temprana a la que el límite deja volver a intentarlo.
      retryAfter?: Date;
      // Solo mail_account_not_connected: mismo código que el MailSender.
      accountCode?: 'NO_ACCOUNT' | 'ACCOUNT_EXPIRED' | 'ACCOUNT_REVOKED';
    };

export interface SendGuardInput {
  draftId: string;
  // verify() ya eligió la aprobación; send() deja que el guard busque la vigente.
  approvalId?: string;
  // true: gasta la aprobación, de forma atómica, solo si todo lo demás pasó.
  consume: boolean;
  // false en verify(): el MCP de Gmail envía con su propia cuenta.
  requireMailAccount: boolean;
  now?: Date;
  // Cliente de la transacción que tiene el candado de envíos (send-lock.ts):
  // contar, consumir y registrar deben ir bajo el mismo candado.
  db?: Prisma.TransactionClient;
  // Cola (B1-S3): una aprobación caducada sigue valiendo hasta este instante
  // (tope desde que se encoló). Solo si no se había gastado.
  expiryGraceUntil?: Date;
  // Cola (B1-S3): reintento tras un fallo transitorio; la aprobación ya se gastó
  // al intentar enviar y se reutiliza (sin consumirla otra vez).
  reuseConsumed?: boolean;
}

// REQ-058 / AC12. Único punto que decide si un correo puede salir; lo usan
// send() (backend) y verify() (plugin/MCP). Cada bloqueo es un resultado
// tipado: quien llama lo audita; aquí nunca se gasta la aprobación si se bloquea.
@Injectable()
export class SendGuard {
  constructor(
    private readonly prisma: PrismaService,
    private readonly doNotContact: DoNotContactService,
    private readonly settings: SystemSettingsService,
    // B2: re-renderiza plantilla y lee el adjunto (build devuelve null en borradores clásicos).
    private readonly snapshots: DraftSnapshotService,
  ) {}

  async check(input: SendGuardInput): Promise<SendGuardResult> {
    // 0. Parada de emergencia (REQ-059): nada sale, ni por el backend, ni por la
    // cola ni por el plugin. Antes de todo lo demás: no gasta ni toca nada.
    if ((await this.settings.get()).killSwitch) return { ok: false, reason: 'kill_switch' };

    const now = input.now ?? new Date();
    const db = input.db ?? this.prisma;
    const draft = await db.outreachDraft.findUnique({
      where: { id: input.draftId },
      include: { recipientChannel: true, jobOpportunity: true, approvals: true },
    });
    if (!draft) return { ok: false, reason: 'no_valid_approval' };

    // 0b. S12: un borrador de candidatura de una candidatura ya enviada no sale (ni gasta la aprobación).
    if (await blockingApplicationSend(db, draft)) return { ok: false, reason: 'application_already_sent' };

    // 1. Aprobación vigente y sin usar.
    // Reutilizar una aprobación gastada exige saber cuál: nunca «alguna».
    if (input.reuseConsumed && !input.approvalId) return { ok: false, reason: 'no_valid_approval' };
    const grace = input.expiryGraceUntil && input.expiryGraceUntil > now;
    const live = draft.approvals.filter(
      (a) =>
        (!input.approvalId || a.id === input.approvalId) &&
        (input.reuseConsumed
          ? a.usedAt !== null
          : a.usedAt === null && (a.expiresAt > now || grace)),
    );
    if (live.length === 0) return { ok: false, reason: 'no_valid_approval' };

    // 2. Hash del contenido ACTUAL (RULE-002/RULE-011).
    const recipientEmail = normalizeValue(draft.recipientChannel.value, 'EMAIL');
    const hashFor = (address: string) =>
      computeDraftHash({ body: draft.body, recipientChannelId: draft.recipientChannelId, attachments: draft.attachments, recipientAddress: address });
    // Hash de duplicados (paso 6): el contentHash del borrador, sin dirección.
    const currentHash = computeDraftHash({
      body: draft.body,
      recipientChannelId: draft.recipientChannelId,
      attachments: draft.attachments,
    });
    // B2: con plantilla o adjunto, la aprobación cubre además asunto, plantilla@versión,
    // el render exacto y el sha256 del PDF; se rehace todo ahora y cualquier diferencia
    // (o cualquier fallo al rehacerlo) bloquea antes de gastar nada.
    let snapshot: DraftSnapshot | null = null;
    if (draft.templateKey || draft.attachments.some((a) => a.startsWith('artifact:'))) {
      try {
        snapshot = (await this.snapshots.build(draft, db)) ?? null;
      } catch (err) {
        if (!(err instanceof SnapshotError)) throw err;
        return { ok: false, reason: 'content_changed' };
      }
      if (!snapshot) return { ok: false, reason: 'content_changed' };
    }
    const approvalHash = snapshot?.approvalHash ?? hashFor(recipientEmail);
    // S10: la aprobación guarda la dirección aprobada; sin ella (anterior a S10) no vale.
    const approval = live.find(
      (a) =>
        a.approvedHash === approvalHash &&
        a.approvedRecipient === draft.recipientChannelId &&
        a.approvedAddress === recipientEmail,
    );
    if (!approval) {
      // Mismo canal pero otra dirección que la aprobada: motivo propio (no se gasta nada).
      const moved = live.some(
        (a) => a.approvedRecipient === draft.recipientChannelId && !!a.approvedAddress && a.approvedAddress !== recipientEmail,
      );
      if (moved) return { ok: false, reason: 'recipient_changed' };
      // Aprobación vigente de este canal sin dirección guardada (anterior a S10): re-aprobar.
      const legacy = live.some((a) => !a.approvedAddress && a.approvedRecipient === draft.recipientChannelId);
      return { ok: false, reason: legacy ? 'approval_outdated' : 'content_changed' };
    }
    const approvalId = approval.id;

    // 3. Destinatario en la lista de no contactar (email o dominio).
    if (await this.doNotContact.isBlocked(recipientEmail)) return { ok: false, reason: 'do_not_contact' };
    // isBlocked ya bloquea lo que no tiene forma de email; aquí el dominio es seguro.
    const recipientDomain = isEmailShape(recipientEmail) ? recipientEmail.slice(recipientEmail.lastIndexOf('@') + 1) : '';

    // 4. Límites: solo los primeros contactos cuentan (DEC-092).
    const firstContact = await isFirstContact(db, recipientEmail);
    if (firstContact) {
      const { sendLimits } = await this.settings.get();
      // AC8: un primer correo sin la línea de baja no sale. Se exige la línea GUARDADA en el
      // borrador (la que se aprobó dentro del hash), no la configurada ahora.
      if (!draft.unsubscribeLine || !hasUnsubscribeLine(draft.body, draft.unsubscribeLine)) return { ok: false, reason: 'missing_unsubscribe_line', approvalId };
      const { start, end } = zonedDayRange(now, sendLimits.timezone);
      const today = await db.communicationEvent.count({
        where: { OR: DELIVERED, occurredAt: { gte: start, lt: end }, detail: { path: ['firstContact'], equals: true } },
      });
      if (today >= sendLimits.perDay) return { ok: false, reason: 'rate_limited_daily', approvalId, retryAfter: end };

      // El límite por dominio es una ventana móvil de domainCooldownDays×24 h
      // desde el último primer contacto a ese dominio. No aplica a correo
      // genérico (gmail.com, outlook.com…): ahí el dominio no identifica a una
      // empresa, así que personas distintas no se limitan entre sí (sí el
      // límite diario y la lista de no contactar).
      if (sendLimits.domainCooldownDays > 0 && !PUBLIC_MAIL_DOMAINS.has(recipientDomain)) {
        const windowMs = sendLimits.domainCooldownDays * DAY_MS;
        const last = await db.communicationEvent.findFirst({
          where: {
            OR: DELIVERED,
            occurredAt: { gt: new Date(now.getTime() - windowMs) },
            AND: [
              { detail: { path: ['firstContact'], equals: true } },
              { detail: { path: ['recipientDomain'], equals: recipientDomain } },
            ],
          },
          orderBy: { occurredAt: 'desc' },
          select: { occurredAt: true },
        });
        if (last) {
          return { ok: false, reason: 'rate_limited_domain', approvalId, retryAfter: new Date(last.occurredAt.getTime() + windowMs) };
        }
      }
    }

    // 5. Oferta vigente (si el borrador cuelga de una).
    const offer = draft.jobOpportunity;
    if (offer) {
      if (offer.lifecycle === 'DUPLICATE') return { ok: false, reason: 'offer_closed' };
      const stale = offer.lastVerifiedAt.getTime() < now.getTime() - STALE_AFTER_DAYS * DAY_MS;
      if (offer.lifecycle === 'OUTDATED' || offer.certainty === 'OUTDATED' || stale) {
        return { ok: false, reason: 'offer_outdated' };
      }
    }

    // 6. No hay ya un envío igual (mismo contenido y destinatario) para ese objetivo.
    const duplicates = await db.communicationEvent.count({
      where: {
        OR: DELIVERED,
        draft: {
          contentHash: currentHash,
          jobOpportunityId: draft.jobOpportunityId,
          companyTargetId: draft.companyTargetId,
        },
      },
    });
    if (duplicates > 0) return { ok: false, reason: 'already_sent' };

    // 7. Cuenta de correo conectada (solo si el envío usa nuestra cuenta).
    if (input.requireMailAccount) {
      const account = await db.mailAccount.findFirst({ orderBy: { connectedAt: 'desc' } });
      if (!account) return { ok: false, reason: 'mail_account_not_connected', accountCode: 'NO_ACCOUNT' };
      if (account.status === 'EXPIRED') return { ok: false, reason: 'mail_account_not_connected', accountCode: 'ACCOUNT_EXPIRED' };
      if (account.status === 'REVOKED') return { ok: false, reason: 'mail_account_not_connected', accountCode: 'ACCOUNT_REVOKED' };
    }

    // Todo en regla: gastar la aprobación (un solo uso) en una sola sentencia.
    if (input.consume && !input.reuseConsumed) {
      const used = await db.outreachApproval.updateMany({
        where: { id: approval.id, usedAt: null, ...(grace ? {} : { expiresAt: { gt: now } }) },
        data: { usedAt: now },
      });
      if (used.count !== 1) return { ok: false, reason: 'approval_already_used' };
    }
    return { ok: true, approvalId, firstContact, recipientEmail, recipientDomain, ...(snapshot ? { snapshot } : {}) };
  }
}
