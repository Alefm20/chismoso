import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';

export interface Block<T> {
  // De dónde sale: solo datos ya guardados, nada generado (AC7).
  source: string;
  data: T;
}
const block = <T>(source: string, data: T): Block<T> => ({ source, data });

// B5-S2 · REQ-069 AC7. Ficha de preparación armada solo con datos guardados.
@Injectable()
export class InterviewPrepService {
  constructor(private readonly prisma: PrismaService) {}

  async prep(id: string) {
    const interview = await this.prisma.interview.findUnique({
      where: { id },
      include: { application: { include: { jobOpportunity: { include: { company: true } }, companyTarget: { include: { company: true } } } } },
    });
    if (!interview) throw new NotFoundException('interview not found');
    const { application } = interview;
    const company = application.jobOpportunity?.company ?? application.companyTarget?.company ?? null;
    const job = application.jobOpportunity;

    const [enrichment, resume, messages, sentResume] = await Promise.all([
      company
        ? this.prisma.companyEnrichment.findFirst({
            where: { companyId: company.id, status: 'COMPLETED' },
            orderBy: { finishedAt: 'desc' },
            select: { id: true, result: true, finishedAt: true },
          })
        : null,
      this.prisma.resumeDocument.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { id: true, version: true, format: true, source: true, template: true, createdAt: true },
      }),
      company
        ? this.prisma.mailMessage.findMany({
            where: { contact: { companyId: company.id } },
            orderBy: { sentAt: 'desc' },
            take: 20,
            select: { id: true, subject: true, sentAt: true, direction: true },
          })
        : [],
      this.sentResume(application.id),
    ]);

    return {
      interviewId: interview.id,
      company: company
        ? block('Company (ficha guardada)', {
            id: company.id,
            name: company.name,
            website: company.website,
            industry: company.industry,
            size: company.size,
            country: company.country,
            city: company.city,
            technologies: company.technologies,
            description: company.description,
          })
        : null,
      enrichment: enrichment
        ? block(`CompanyEnrichment ${enrichment.id} (investigación de la web pública)`, { finishedAt: enrichment.finishedAt, result: enrichment.result })
        : null,
      job: job
        ? block('JobOpportunity (oferta guardada)', {
            id: job.id,
            title: job.title,
            description: job.description,
            requirements: job.requirements,
            technologies: job.technologies,
            modality: job.modality,
            location: job.location,
            originalUrl: job.originalUrl,
          })
        : null,
      application: block('Application', { id: application.id, stage: application.stage, createdAt: application.createdAt }),
      // B2: el CV que de verdad salió (artefacto del intento SENT); null si aún no hay envío con PDF.
      sentResume: sentResume ? block('ApplicationArtifact (CV adjunto del intento de envío SENT)', sentResume) : null,
      // Referencia: el último CV subido, que puede no ser el que se envió.
      resume: resume ? block('ResumeDocument (último CV guardado; puede no ser el que se envió: ver «CV enviado»)', resume) : null,
      mailThread: block(
        'MailMessage (correos con contactos de esa empresa; solo asunto, fecha y dirección)',
        messages.map((m) => ({ subject: m.subject, sentAt: m.sentAt, direction: m.direction })),
      ),
      notes: block('Interview (notas de la persona)', { notes: interview.notes, prepNotes: interview.prepNotes }),
    };
  }

  // Intento SENT más reciente de la candidatura -> su borrador -> el artefacto CV que llevaba adjunto.
  private async sentResume(applicationId: string) {
    const attempt = await this.prisma.submissionAttempt.findFirst({
      where: { applicationId, channel: 'EMAIL', status: 'SENT' },
      orderBy: { updatedAt: 'desc' },
    });
    if (!attempt?.outreachDraftId) return null;
    const draft = await this.prisma.outreachDraft.findUnique({ where: { id: attempt.outreachDraftId }, select: { attachments: true } });
    const ref = draft?.attachments.find((a) => a.startsWith('artifact:'));
    if (!ref) return null;
    const artifact = await this.prisma.applicationArtifact.findFirst({ where: { id: ref.slice('artifact:'.length), applicationId } });
    if (!artifact) return null;
    return {
      attemptId: attempt.id,
      sentAt: attempt.updatedAt,
      artifactId: artifact.id,
      kind: artifact.kind,
      version: artifact.version,
      sha256: artifact.sha256,
      filename: artifact.filename,
      // Descarga por el proxy de la web y página de la candidatura.
      downloadPath: `/api/applications/${applicationId}/artifacts/${artifact.id}/file`,
      applicationPath: `/applications/${applicationId}`,
    };
  }
}
