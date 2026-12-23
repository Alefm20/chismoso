import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { computeDraftHash } from './draft-hash.js';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { normalizeValue } from '../do-not-contact/do-not-contact.schemas.js';
import { DELIVERED, isFirstContact } from '../communications/first-contact.js';
import { hasUnsubscribeLine as hasLine, stripUnsubscribeLine, withUnsubscribeLine } from '../communications/unsubscribe-line.js';
import { emailTemplateVersion } from '../email-templates/index.js';
import { inheritedTemplateKey } from './template-inheritance.js';
import type { CreateDraftInput, ReviseDraftInput } from './drafts.schemas.js';

@Injectable()
export class DraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SystemSettingsService,
  ) {}

  // REQ-095 AC8. Si el borrador es un primer contacto por correo, la línea de baja
  // se añade al cuerpo AQUÍ (al crear o editar), no al enviar: así se ve en la
  // aprobación, entra en el hash (RULE-002) y lo aprobado es exactamente lo que sale.
  // Respuestas en hilo y seguimientos no la llevan (isFirstContact los excluye).
  private async withBaja(
    body: string,
    recipientChannelId: string,
    replaces: (string | null)[] = [],
  ): Promise<{ body: string; unsubscribeLine: string | null }> {
    const channel = await this.prisma.contactChannel.findUnique({ where: { id: recipientChannelId } });
    if (!channel || channel.type !== 'EMAIL') return { body, unsubscribeLine: null };
    if (!(await isFirstContact(this.prisma, normalizeValue(channel.value, 'EMAIL')))) return { body, unsubscribeLine: null };
    const line = (await this.settings.get()).sendLimits.unsubscribeLine.trim();
    // Al editar, la línea guardada (y la actual) se sustituyen por la actual: nunca dos.
    let clean = body;
    for (const old of [...replaces, line]) clean = stripUnsubscribeLine(clean, old);
    return { body: withUnsubscribeLine(clean, line), unsubscribeLine: line };
  }

  async list(targetType?: 'JOB_OPPORTUNITY' | 'COMPANY_TARGET', targetId?: string) {
    return this.prisma.outreachDraft.findMany({
      where: {
        targetType,
        jobOpportunityId: targetType === 'JOB_OPPORTUNITY' ? targetId : undefined,
        companyTargetId: targetType === 'COMPANY_TARGET' ? targetId : undefined,
      },
      orderBy: { createdAt: 'desc' },
      include: {
        recipientChannel: true,
        jobOpportunity: { include: { company: true } },
        companyTarget: { include: { company: true } },
        approvals: { orderBy: { createdAt: 'desc' } },
      },
    });
  }

  async get(id: string) {
    const draft = await this.prisma.outreachDraft.findUnique({
      where: { id },
      include: {
        recipientChannel: true,
        jobOpportunity: { include: { company: true } },
        companyTarget: { include: { company: true } },
        approvals: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!draft) throw new NotFoundException('draft not found');
    return draft;
  }

  async create(input: CreateDraftInput, client: ClientName) {
    const { body, unsubscribeLine } = await this.withBaja(input.body, input.recipientChannelId);
    const contentHash = computeDraftHash({
      body,
      recipientChannelId: input.recipientChannelId,
      attachments: input.attachments,
    });

    // Seguimientos y agradecimientos: sin plantilla propia heredan la de la primera candidatura a esa empresa.
    const channel = input.templateKey ? null : await this.prisma.contactChannel.findUnique({ where: { id: input.recipientChannelId } });
    const templateKey = input.templateKey ?? (channel ? await inheritedTemplateKey(this.prisma, channel.companyId) : null);

    const draft = await this.prisma.outreachDraft.create({
      data: {
        targetType: input.targetType,
        jobOpportunityId: input.jobOpportunityId,
        companyTargetId: input.companyTargetId,
        recipientChannelId: input.recipientChannelId,
        subject: input.subject,
        body,
        unsubscribeLine,
        attachments: input.attachments,
        citedFactIds: input.citedFactIds,
        citedEvidenceIds: input.citedEvidenceIds,
        contentHash,
        ...(templateKey ? { templateKey, templateVersion: emailTemplateVersion(templateKey) } : {}),
      },
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'draft.created',
      entityType: 'OutreachDraft',
      entityId: draft.id,
      after: { subject: draft.subject, version: draft.version },
    });

    return draft;
  }

  // REQ-014: editar un borrador crea una versión nueva y marca la anterior
  // SUPERSEDED en vez de mutarla; cualquier Approval de la versión vieja
  // deja de servir porque ya no coincide con el draft actual (RULE-002).
  async revise(id: string, input: ReviseDraftInput, client: ClientName) {
    const previous = await this.get(id);
    if (previous.status === 'SUPERSEDED') {
      throw new BadRequestException('this version has already been superseded');
    }
    // Un descartado no se «resucita» creando una versión nueva: descartar es definitivo.
    if (previous.status === 'REJECTED') {
      throw new BadRequestException('this draft was discarded: it cannot be revised');
    }
    // En la cola (o con resultado desconocido) saldría lo aprobado: antes la persona lo cancela en Comunicaciones.
    const queued = await this.prisma.queuedSend.findUnique({ where: { draftId: id }, select: { status: true } });
    if (queued && (queued.status === 'QUEUED' || queued.status === 'UNKNOWN_OUTCOME')) {
      throw new ConflictException('this email is in the send queue: cancel it in Communications before revising it');
    }

    // S12: una versión ya enviada (o con el envío en curso o de resultado desconocido) no se revisa: así no se
    // puede derivar de ella un borrador «nuevo» (p. ej. sin adjunto) para saltarse el envío único.
    if ((await this.prisma.communicationEvent.count({ where: { draftId: id, OR: DELIVERED } })) > 0) {
      throw new ConflictException('this version was already sent (or is being sent): it cannot be revised');
    }
    const recipientChannelId = input.recipientChannelId ?? previous.recipientChannelId;
    const baja = await this.withBaja(input.body ?? previous.body, recipientChannelId, [previous.unsubscribeLine]);
    // Si ya no es primer contacto, el cuerpo queda como está (y con la línea que tuviera).
    const body = baja.body;
    const unsubscribeLine = baja.unsubscribeLine ?? (previous.unsubscribeLine && hasLine(body, previous.unsubscribeLine) ? previous.unsubscribeLine : null);
    const attachments = input.attachments ?? previous.attachments;
    const contentHash = computeDraftHash({ body, recipientChannelId, attachments });
    // undefined = conserva la plantilla; null = la quita; clave = la cambia (con su versión vigente).
    const templateKey = input.templateKey === undefined ? previous.templateKey : input.templateKey;
    const templateVersion = input.templateKey === undefined ? previous.templateVersion : input.templateKey ? emailTemplateVersion(input.templateKey) : null;

    const next = await this.prisma.$transaction(async (tx) => {
      await tx.outreachDraft.update({
        where: { id: previous.id },
        data: { status: 'SUPERSEDED' },
      });
      return tx.outreachDraft.create({
        data: {
          targetType: previous.targetType,
          jobOpportunityId: previous.jobOpportunityId,
          companyTargetId: previous.companyTargetId,
          recipientChannelId,
          subject: input.subject ?? previous.subject,
          body,
          unsubscribeLine,
          attachments,
          citedFactIds: input.citedFactIds ?? previous.citedFactIds,
          citedEvidenceIds: input.citedEvidenceIds ?? previous.citedEvidenceIds,
          contentHash,
          templateKey,
          templateVersion,
          version: previous.version + 1,
          previousVersionId: previous.id,
        },
      });
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'draft.revised',
      entityType: 'OutreachDraft',
      entityId: next.id,
      before: { previousVersionId: previous.id, version: previous.version },
      after: { version: next.version },
    });

    return next;
  }
}
