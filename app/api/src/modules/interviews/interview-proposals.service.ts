import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { AuditActorType } from '../../generated/prisma/enums.js';
import type { InterviewDetection } from '../communications/interview-detector.js';
import { InterviewsService } from './interviews.service.js';
import type { ConfirmProposalInput, ListProposalsQuery } from './interviews.schemas.js';

const INACTIVE_STAGES = ['REJECTED', 'WITHDRAWN', 'NO_RESPONSE'] as const;

// B5-S2 · REQ-069 AC6. Propuestas de entrevista detectadas en correos entrantes.
// Nunca crean la entrevista solas: la persona confirma (con sus ediciones) o descarta.
@Injectable()
export class InterviewProposalsService {
  private readonly logger = new Logger(InterviewProposalsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly interviews: InterviewsService,
  ) {}

  private actor(client: ClientName): { actorType: AuditActorType; actorId: string } {
    return { actorType: client === 'plugin' ? 'AGENT' : 'PERSON', actorId: client };
  }

  // Candidatura sugerida solo si la empresa tiene exactamente una activa.
  async suggestApplication(companyId: string | null): Promise<string | null> {
    if (!companyId) return null;
    const apps = await this.prisma.application.findMany({
      where: {
        stage: { notIn: [...INACTIVE_STAGES] },
        OR: [{ jobOpportunity: { companyId } }, { companyTarget: { companyId } }],
      },
      select: { id: true },
      take: 2,
    });
    return apps.length === 1 ? apps[0].id : null;
  }

  // Idempotente por gmailMessageId (único). Lo llama mail-sync solo con correos INBOUND.
  async createFromMail(input: {
    gmailMessageId: string;
    subject: string;
    companyId: string | null;
    contactEmail: string;
    interviewerName?: string | null;
    detection: InterviewDetection;
  }) {
    const { detection: d } = input;
    const suggestedApplicationId = await this.suggestApplication(input.companyId);
    let proposal;
    try {
      proposal = await this.prisma.interviewProposal.create({
        data: {
          gmailMessageId: input.gmailMessageId,
          companyId: input.companyId,
          suggestedApplicationId,
          startsAt: d.startsAt,
          timeZone: d.timeZone,
          durationMin: d.durationMin,
          type: d.type,
          meetingUrl: d.meetingUrl,
          address: d.address,
          interviewerName: input.interviewerName ?? null,
          interviewerEmail: input.contactEmail,
          subject: input.subject.slice(0, 500),
          evidence: d.evidence,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
      throw err;
    }
    await this.audit.record({
      actorType: 'SYSTEM',
      actorId: 'mail-sync',
      action: 'interview.proposal_created',
      entityType: 'InterviewProposal',
      entityId: proposal.id,
      after: { gmailMessageId: input.gmailMessageId, confidence: d.confidence },
    });
    await this.notifications.notify({
      kind: 'INTERVIEW',
      severity: 'INFO',
      title: `Posible entrevista detectada en un correo de ${input.contactEmail}`,
      body: 'Revisa los datos y confirma o descarta la propuesta.',
      link: '/interviews',
      entityType: 'InterviewProposal',
      entityId: proposal.id,
      dedupeKey: `interview-proposal:${input.gmailMessageId}`,
    });
    return proposal;
  }

  list(query: ListProposalsQuery) {
    return this.prisma.interviewProposal.findMany({
      where: { status: query.status },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async load(id: string) {
    const row = await this.prisma.interviewProposal.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('proposal not found');
    return row;
  }

  async confirm(id: string, input: ConfirmProposalInput, client: ClientName) {
    const proposal = await this.load(id);
    const { allowOtherCompany, ...interviewInput } = input;
    // La candidatura elegida debe ser de la empresa del correo, salvo permiso explícito.
    if (proposal.companyId && !allowOtherCompany) {
      const app = await this.prisma.application.findUnique({
        where: { id: interviewInput.applicationId },
        select: { jobOpportunity: { select: { companyId: true } }, companyTarget: { select: { companyId: true } } },
      });
      const appCompany = app?.jobOpportunity?.companyId ?? app?.companyTarget?.companyId ?? null;
      if (app && appCompany !== proposal.companyId) {
        throw new BadRequestException('application belongs to another company than the email contact; send allowOtherCompany: true to confirm anyway');
      }
    }
    // Reclamo atómico: dos confirmaciones a la vez no crean dos entrevistas.
    const claim = await this.prisma.interviewProposal.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'CONFIRMED' },
    });
    if (claim.count !== 1) throw new ConflictException('proposal is not pending');
    let interview;
    try {
      // Reutiliza el servicio de S1: su transacción y el cambio de etapa (AC2).
      interview = await this.interviews.create(interviewInput, client);
    } catch (err) {
      await this.prisma.interviewProposal.updateMany({ where: { id, status: 'CONFIRMED', interviewId: null }, data: { status: 'PENDING' } });
      throw err;
    }
    // Enlazar interviewId con reintentos. Si no se logra, la propuesta vuelve a PENDING con
    // interviewId null (nunca CONFIRMED sin interviewId); la entrevista ya existe y se devuelve,
    // y el fallo queda en el log.
    let linked = false;
    for (let attempt = 1; attempt <= 3 && !linked; attempt++) {
      try {
        await this.prisma.interviewProposal.update({ where: { id }, data: { interviewId: interview.id } });
        linked = true;
      } catch (err) {
        this.logger.error(`proposal ${id}: link interview ${interview.id} failed (attempt ${attempt}): ${(err as Error).message}`);
      }
    }
    if (!linked) {
      await this.prisma.interviewProposal.updateMany({ where: { id, status: 'CONFIRMED', interviewId: null }, data: { status: 'PENDING' } }).catch(() => undefined);
    }
    await this.audit.record({
      ...this.actor(client),
      action: 'interview.proposal_confirmed',
      entityType: 'InterviewProposal',
      entityId: id,
      after: {
        interviewId: interview.id,
        suggestedApplicationId: proposal.suggestedApplicationId,
        applicationId: interviewInput.applicationId,
        linked,
      },
    });
    return interview;
  }

  async discard(id: string, client: ClientName) {
    await this.load(id);
    const { count } = await this.prisma.interviewProposal.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'DISCARDED' },
    });
    if (count !== 1) throw new ConflictException('proposal is not pending');
    await this.audit.record({
      ...this.actor(client),
      action: 'interview.proposal_discarded',
      entityType: 'InterviewProposal',
      entityId: id,
    });
    return this.load(id);
  }
}
