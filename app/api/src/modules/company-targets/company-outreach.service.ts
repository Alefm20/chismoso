import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { DraftsService } from '../drafts/drafts.service.js';
import { DoNotContactService } from '../do-not-contact/do-not-contact.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { PrepareOutreachEmailInput } from './company-targets.schemas.js';
import { blockingOutreachSend } from './outreach-sent.js';

// S4 (D) · Correo a un prospecto. Solo PREPARA: valida el contacto (correo de esa misma empresa,
// fuera de la lista de no contactar) y crea el OutreachDraft COMPANY_TARGET por DraftsService
// (contentHash RULE-002, línea de baja). Aprobar y enviar son solo de la persona: lo hace la
// ActionProposal `outreach_email` al confirmarla en la tarjeta (RULE-001, RULE-011).
@Injectable()
export class CompanyOutreachService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: DraftsService,
    private readonly doNotContact: DoNotContactService,
  ) {}

  async prepareEmail(companyTargetId: string, input: PrepareOutreachEmailInput, client: ClientName) {
    const target = await this.prisma.companyTarget.findUnique({ where: { id: companyTargetId }, include: { company: true } });
    if (!target) throw new NotFoundException('company target not found');
    const channel = await this.prisma.contactChannel.findUnique({ where: { id: input.contactChannelId } });
    if (!channel) throw new BadRequestException('contact not found');
    if (channel.type !== 'EMAIL') throw new BadRequestException('the contact is not an email address');
    if (channel.companyId !== target.companyId) throw new BadRequestException('the contact does not belong to this company');
    if (await this.doNotContact.isBlocked(channel.value)) {
      throw new BadRequestException('do_not_contact: this address or its domain is on the do-not-contact list');
    }
    if (await blockingOutreachSend(this.prisma, target.id, channel.id)) {
      throw new BadRequestException('already_sent: an email to this contact of this prospect was already sent or is queued');
    }
    const citedEvidenceIds = [...new Set(input.citedEvidenceIds ?? [])];
    if (citedEvidenceIds.length > 0) {
      const found = await this.prisma.evidence.findMany({
        where: { id: { in: citedEvidenceIds }, entityType: 'CompanyTarget', entityId: target.id },
        select: { id: true },
      });
      if (found.length !== citedEvidenceIds.length) throw new BadRequestException('cited evidence must belong to this company target');
    }
    let draft = await this.drafts.create(
      {
        targetType: 'COMPANY_TARGET',
        companyTargetId: target.id,
        recipientChannelId: channel.id,
        subject: input.subject,
        body: input.body,
        attachments: [],
        citedEvidenceIds,
        citedFactIds: input.citedFactIds ?? [],
      },
      client,
    );
    // DraftsService hereda la plantilla de la empresa; aquí el correo es texto plano para que lo
    // aprobado (hash) sea exactamente lo que se ve en la tarjeta. Se quita sin tocar drafts/**.
    if (draft.templateKey) draft = await this.drafts.revise(draft.id, { templateKey: null }, client);
    // La vista previa es el borrador guardado (con la línea de baja si es primer contacto): lo que se aprobaría.
    return {
      draftId: draft.id,
      version: draft.version,
      contentHash: draft.contentHash,
      status: draft.status,
      company: target.company.name,
      to: channel.value,
      subject: draft.subject,
      body: draft.body,
      templateKey: draft.templateKey,
      next: 'propose_outreach_send with this draftId; the person approves and sends it by confirming the card',
    };
  }
}
