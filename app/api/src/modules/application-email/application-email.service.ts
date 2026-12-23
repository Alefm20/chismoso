import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { ApplicationsService } from '../applications/applications.service.js';
import { ApplicationPackageService } from '../applications/application-package.service.js';
import { DraftsService } from '../drafts/drafts.service.js';
import { DraftSnapshotService, artifactRef } from '../communications/draft-snapshot.service.js';
import { stripUnsubscribeLine } from '../communications/unsubscribe-line.js';
import { ProfileService } from '../profile/profile.service.js';
import { ResumeGenerationService } from '../profile/resume-generation/resume-generation.service.js';
import type { ResumeMasterContent } from '../profile/resume-generation/resume-master.js';
import { listEmailTemplates, selectTemplate, type EmailTemplateKey } from '../email-templates/index.js';
import { z } from 'zod';
import type { previewEmailSchema } from './application-email.schemas.js';

const CV_KINDS = ['CV_PDF', 'CV_ATS_PDF'] as const;

// B2-S5: lo que usan las tools del agente (preparar candidatura, elegir plantilla,
// vista previa). El agente solo prepara: no aprueba ni envía (RULE-001).
@Injectable()
export class ApplicationEmailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly applications: ApplicationsService,
    private readonly packages: ApplicationPackageService,
    private readonly drafts: DraftsService,
    private readonly snapshots: DraftSnapshotService,
    private readonly profile: ProfileService,
    private readonly resumes: ResumeGenerationService,
  ) {}

  private async offerOf(jobOpportunityId: string) {
    const offer = await this.prisma.jobOpportunity.findUnique({ where: { id: jobOpportunityId }, include: { company: true } });
    if (!offer) throw new NotFoundException('job opportunity not found');
    return offer;
  }

  private async emailChannel(companyId: string) {
    const channels = await this.prisma.contactChannel.findMany({ where: { companyId, type: 'EMAIL' }, orderBy: { createdAt: 'asc' } });
    return channels[0] ?? null;
  }

  private async applicationOf(applicationId: string) {
    const application = await this.prisma.application.findUnique({ where: { id: applicationId } });
    if (!application) throw new NotFoundException('application not found');
    if (application.targetType !== 'JOB_OPPORTUNITY' || !application.jobOpportunityId) {
      throw new BadRequestException('only applications to a job opportunity have an application email');
    }
    return { application, jobOpportunityId: application.jobOpportunityId };
  }

  // S12: el intento EMAIL en SENT de la candidatura (el correo de candidatura sale una sola vez).
  private sentAttempt(applicationId: string) {
    return this.prisma.submissionAttempt.findFirst({ where: { applicationId, channel: 'EMAIL', status: 'SENT' }, orderBy: { createdAt: 'desc' } });
  }

  private alreadySent(attempt: { outreachDraftId: string | null; updatedAt: Date }): never {
    throw new ConflictException({
      statusCode: 409,
      reason: 'already_sent',
      message: 'this application was already sent by email: further messages go as follow-ups',
      sentAt: attempt.updatedAt.toISOString(),
      draftId: attempt.outreachDraftId,
    });
  }

  // Lo realmente enviado (solo lectura): fecha del envío, borrador, destinatario y render. El render se reconstruye
  // con el perfil y la plantilla de hoy, así que solo se da por «lo enviado» si su hash coincide con el de la
  // aprobación gastada en el envío; si no, se devuelve el texto guardado con `reconstructed: false`.
  async sentEmail(applicationId: string) {
    await this.applicationOf(applicationId);
    const attempt = await this.sentAttempt(applicationId);
    if (!attempt) return { sent: false as const };
    const draft = attempt.outreachDraftId
      ? await this.prisma.outreachDraft.findUnique({ where: { id: attempt.outreachDraftId }, include: { recipientChannel: true } })
      : null;
    const event = draft ? await this.prisma.communicationEvent.findFirst({ where: { draftId: draft.id, type: 'SENT' }, orderBy: { occurredAt: 'desc' } }) : null;
    const base = {
      sent: true as const,
      sentAt: (event?.occurredAt ?? attempt.updatedAt).toISOString(),
      draftId: attempt.outreachDraftId,
      gmailMessageId: attempt.gmailMessageId,
    };
    if (!draft) return { ...base, recipient: null, subject: null, templateKey: null, html: null, text: null, attachment: null, reconstructed: false };
    let snapshot = null;
    try {
      snapshot = await this.snapshots.build(draft);
    } catch {
      // Plantilla o perfil cambiaron desde el envío.
    }
    const used = await this.prisma.outreachApproval.findFirst({ where: { draftId: draft.id, usedAt: { not: null } }, orderBy: { usedAt: 'desc' } });
    const exact = !!snapshot && !!used && used.approvedHash === snapshot.approvalHash;
    return {
      ...base,
      recipient: draft.recipientChannel?.value ?? null,
      subject: draft.subject,
      templateKey: draft.templateKey,
      html: exact ? (snapshot?.mail.html ?? null) : null,
      text: exact ? (snapshot?.mail.body ?? draft.body) : draft.body,
      attachment: exact ? (snapshot?.approvedAttachments[0] ?? null) : null,
      reconstructed: exact,
    };
  }

  // Una candidatura por oferta: crea o recupera. Canal EMAIL si la empresa tiene correo
  // de contacto; si no, FORM. Deja un intento PREPARED (ahí queda la evidencia al enviar).
  async prepare(jobOpportunityId: string, client: ClientName) {
    const offer = await this.offerOf(jobOpportunityId);
    const existing = await this.prisma.application.findUnique({ where: { jobOpportunityId } });
    if (existing) {
      const sent = await this.sentAttempt(existing.id);
      if (sent) this.alreadySent(sent);
    }
    const application = existing ?? (await this.applications.create({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId }, client));
    const recipient = await this.emailChannel(offer.companyId);
    const channel = recipient ? ('EMAIL' as const) : ('FORM' as const);
    // S11d: si el canal cambió (p. ej. FORM -> EMAIL al aparecer un correo de contacto), el intento
    // PREPARED del canal anterior ya no es un camino vivo: queda obsoleto (no se borra: es historia).
    await this.prisma.submissionAttempt.updateMany({
      where: { applicationId: application.id, status: 'PREPARED', channel: { not: channel } },
      data: { status: 'SUPERSEDED' },
    });
    const prepared = await this.prisma.submissionAttempt.findFirst({ where: { applicationId: application.id, channel, status: 'PREPARED' }, orderBy: { createdAt: 'desc' } });
    const attempt = prepared ?? (await this.packages.createAttempt(application.id, { channel }, client));
    return {
      applicationId: application.id,
      created: !existing,
      channel,
      attemptId: attempt.id,
      recipient: recipient ? { id: recipient.id, value: recipient.value } : null,
      offer: { id: offer.id, title: offer.title, company: offer.company.name },
      template: selectTemplate({ jobTitle: offer.title, companyName: offer.company.name }),
    };
  }

  async chooseTemplate(applicationId: string) {
    const { jobOpportunityId } = await this.applicationOf(applicationId);
    const offer = await this.offerOf(jobOpportunityId);
    return { ...selectTemplate({ jobTitle: offer.title, companyName: offer.company.name }), templates: listEmailTemplates() };
  }

  // El CV adaptado de la candidatura si existe (el más reciente); si no, se genera con el
  // motor actual a partir del CV maestro y se guarda como artefacto para que la persona lo vea.
  async ensureCv(applicationId: string, client: ClientName) {
    const existing = await this.prisma.applicationArtifact.findFirst({ where: { applicationId, kind: { in: [...CV_KINDS] } }, orderBy: [{ createdAt: 'desc' }] });
    if (existing) return { ...existing, generated: false as const };
    const master = await this.profile.getResumeMaster();
    if (!master) throw new BadRequestException('there is no resume draft yet: the CV cannot be generated');
    const content = master.content as unknown as ResumeMasterContent;
    const { previewHash, pages } = await this.resumes.previewVersion(content);
    const pdf = await this.resumes.readPreview(previewHash);
    const artifact = await this.packages.createArtifact(
      applicationId,
      { kind: 'CV_PDF', contentBase64: pdf.toString('base64'), provenance: { generator: 'resume-master', previewHash, pages } },
      client,
    );
    return { ...artifact, generated: true as const };
  }

  // Borrador con plantilla y CV adjunto (crea o revisa el vigente) + render exacto.
  // Cambiar de plantilla = versión nueva del borrador: la aprobación se rehace.
  async preview(applicationId: string, input: z.input<typeof previewEmailSchema>, client: ClientName) {
    const { jobOpportunityId } = await this.applicationOf(applicationId);
    const sent = await this.sentAttempt(applicationId);
    if (sent) this.alreadySent(sent);
    const offer = await this.offerOf(jobOpportunityId);
    const recipient = await this.emailChannel(offer.companyId);
    if (!recipient) throw new BadRequestException('the company has no contact email: this application goes by form');
    const chosen = input.templateKey ? { key: input.templateKey as EmailTemplateKey, reason: 'Elegida por la persona o el agente.' } : selectTemplate({ jobTitle: offer.title, companyName: offer.company.name });
    const attachments = input.attachCv !== false ? [artifactRef((await this.ensureCv(applicationId, client)).id)] : [];

    const current = await this.prisma.outreachDraft.findFirst({
      where: { jobOpportunityId, status: { in: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] } },
      orderBy: { createdAt: 'desc' },
    });
    const same =
      current &&
      current.subject === input.subject &&
      current.templateKey === chosen.key &&
      current.attachments.join('|') === attachments.join('|') &&
      stripUnsubscribeLine(current.body, current.unsubscribeLine).trim() === input.body.trim();
    const draft = same
      ? current
      : current
        ? await this.drafts.revise(current.id, { subject: input.subject, body: input.body, templateKey: chosen.key, attachments }, client)
        : await this.drafts.create(
            { targetType: 'JOB_OPPORTUNITY', jobOpportunityId, recipientChannelId: recipient.id, subject: input.subject, body: input.body, templateKey: chosen.key, attachments, citedFactIds: [], citedEvidenceIds: [] },
            client,
          );
    const snapshot = await this.snapshots.build(draft as never);
    if (!snapshot) throw new BadRequestException('the draft has no template to render');
    return {
      draftId: draft.id,
      templateKey: chosen.key,
      reason: chosen.reason,
      subject: input.subject,
      recipient: { id: recipient.id, value: recipient.value },
      html: snapshot.mail.html ?? '',
      text: snapshot.mail.body,
      attachment: snapshot.approvedAttachments[0] ?? null,
      templates: listEmailTemplates(),
    };
  }

  // Vista previa de un borrador guardado (sin tocarlo): lo que verá quien reciba el correo.
  // Cambiar de plantilla es revisar el borrador (PATCH /drafts/:id/revise), no un parámetro de esta lectura.
  async previewDraft(draftId: string) {
    const draft = await this.prisma.outreachDraft.findUnique({ where: { id: draftId } });
    if (!draft) throw new NotFoundException('draft not found');
    let snapshot;
    try {
      snapshot = await this.snapshots.build(draft);
    } catch (err) {
      throw new BadRequestException(`the email cannot be rendered: ${(err as Error).message}`);
    }
    if (!snapshot || !draft.templateKey) throw new BadRequestException('the draft has no template to preview');
    const offer = draft.jobOpportunityId ? await this.offerOf(draft.jobOpportunityId) : null;
    return {
      draftId: draft.id,
      status: draft.status,
      templateKey: draft.templateKey,
      templateVersion: draft.templateVersion,
      suggested: offer ? selectTemplate({ jobTitle: offer.title, companyName: offer.company.name }) : null,
      subject: draft.subject,
      html: snapshot.mail.html ?? '',
      text: snapshot.mail.body,
      attachment: snapshot.approvedAttachments[0] ?? null,
      templates: listEmailTemplates(),
    };
  }
}
