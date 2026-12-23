import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { DraftsService } from '../drafts/drafts.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { ThankYouInput } from './interviews.schemas.js';

// B5-S2 · REQ-069 AC8. «Preparar agradecimiento»: crea un borrador normal con
// DraftsService.create (aprobación, SendGuard, línea de baja y cola intactos).
// Nunca envía ni crea canales.
@Injectable()
export class InterviewThankYouService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: DraftsService,
    private readonly audit: AuditService,
  ) {}

  async prepare(id: string, input: ThankYouInput, client: ClientName) {
    const interview = await this.prisma.interview.findUnique({
      where: { id },
      include: { application: { include: { jobOpportunity: { include: { company: true } }, companyTarget: { include: { company: true } } } } },
    });
    if (!interview) throw new NotFoundException('interview not found');
    if (interview.status !== 'DONE') throw new ConflictException('thank-you is only available for a DONE interview');
    const { application } = interview;
    const company = application.jobOpportunity?.company ?? application.companyTarget?.company;
    if (!company) throw new ConflictException('application has no company');

    // Idempotente: si ya hay un agradecimiento de esta entrevista sin enviar (borrador vigente),
    // se devuelve ese en vez de crear otro (salvo que se pida otro canal distinto).
    const prev = await this.prisma.auditEvent.findFirst({
      where: { entityType: 'Interview', entityId: id, action: 'interview.thank_you_drafted' },
      orderBy: { occurredAt: 'desc' },
    });
    const prevDraftId = (prev?.after as { draftId?: string } | null)?.draftId;
    if (prevDraftId) {
      const existing = await this.prisma.outreachDraft.findUnique({ where: { id: prevDraftId }, include: { queuedSend: true, events: { where: { type: 'SENT' } } } });
      const unsent = existing && existing.status !== 'SUPERSEDED' && existing.status !== 'REJECTED' && existing.events.length === 0 && !existing.queuedSend;
      if (unsent && (!input.recipientChannelId || input.recipientChannelId === existing.recipientChannelId)) return existing;
    }

    let channel = null;
    if (input.recipientChannelId) {
      channel = await this.prisma.contactChannel.findUnique({ where: { id: input.recipientChannelId } });
      if (!channel || channel.companyId !== company.id) {
        throw new BadRequestException('recipientChannelId does not belong to this company');
      }
    } else {
      // (b) Canal del hilo donde se detectó la entrevista: remitente del correo de la propuesta
      // confirmada, solo si ya es un canal existente de la empresa (no se crean canales).
      const proposal = await this.prisma.interviewProposal.findFirst({
        where: { interviewId: id, status: 'CONFIRMED' },
        select: { gmailMessageId: true },
      });
      const msg = proposal
        ? await this.prisma.mailMessage.findUnique({ where: { gmailMessageId: proposal.gmailMessageId }, select: { fromAddress: true, contact: { select: { email: true } } } })
        : null;
      const address = (msg?.contact.email ?? msg?.fromAddress)?.trim().toLowerCase();
      if (address) {
        channel = await this.prisma.contactChannel.findFirst({
          where: { companyId: company.id, value: { equals: address, mode: 'insensitive' } },
          orderBy: { createdAt: 'asc' },
        });
      }
    }
    if (!channel && !input.recipientChannelId) {
      // (c) Último borrador de la candidatura.
      const last = await this.prisma.outreachDraft.findFirst({
        where: {
          ...(application.jobOpportunityId ? { jobOpportunityId: application.jobOpportunityId } : { companyTargetId: application.companyTargetId }),
          recipientChannel: { companyId: company.id },
        },
        orderBy: { createdAt: 'desc' },
        include: { recipientChannel: true },
      });
      channel = last?.recipientChannel ?? null;
    }
    if (!channel) {
      const channels = await this.prisma.contactChannel.findMany({
        where: { companyId: company.id },
        orderBy: { createdAt: 'asc' },
        select: { id: true, type: true, value: true, personName: true, role: true },
      });
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: 'no recipient channel known for this application; choose one with recipientChannelId',
        channels,
      });
    }

    const jobTitle = application.jobOpportunity?.title;
    const name = interview.interviewerName ?? channel.personName;
    const body = [
      `Hola${name ? ` ${name}` : ''}:`,
      '',
      `Muchas gracias por el tiempo que me dedicasteis en la entrevista${jobTitle ? ` para el puesto de ${jobTitle}` : ''}. Me ha gustado conocer más sobre ${company.name} y el equipo.`,
      '',
      'Mi interés en el puesto sigue intacto. Quedo a vuestra disposición para lo que necesitéis.',
      '',
      'Un saludo,',
    ].join('\n');

    const draft = await this.drafts.create(
      {
        ...(application.jobOpportunityId
          ? { targetType: 'JOB_OPPORTUNITY' as const, jobOpportunityId: application.jobOpportunityId }
          : { targetType: 'COMPANY_TARGET' as const, companyTargetId: application.companyTargetId as string }),
        recipientChannelId: channel.id,
        subject: `Gracias por la entrevista${jobTitle ? ` · ${jobTitle}` : ''}`,
        body,
        attachments: [],
        citedFactIds: [],
        citedEvidenceIds: [],
      },
      client,
    );
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'interview.thank_you_drafted',
      entityType: 'Interview',
      entityId: id,
      after: { draftId: draft.id, recipientChannelId: channel.id },
    });
    return draft;
  }
}
