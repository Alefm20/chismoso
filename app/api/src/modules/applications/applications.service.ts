import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { CreateApplicationInput, UpdateStageInput } from './applications.schemas.js';

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    return this.prisma.application.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        jobOpportunity: { include: { company: true } },
        companyTarget: { include: { company: true } },
      },
    });
  }

  async get(id: string) {
    const application = await this.prisma.application.findUnique({ where: { id } });
    if (!application) throw new NotFoundException('application not found');
    return application;
  }

  // Con la oferta/empresa a la vista (página de la candidatura).
  async getDetailed(id: string) {
    const application = await this.prisma.application.findUnique({
      where: { id },
      include: { jobOpportunity: { include: { company: true } }, companyTarget: { include: { company: true } } },
    });
    if (!application) throw new NotFoundException('application not found');
    return application;
  }

  async create(input: CreateApplicationInput, client: ClientName) {
    // Una sola candidatura por oferta (unique en jobOpportunityId).
    const application = await this.prisma.application
      .create({
        data: {
          targetType: input.targetType,
          jobOpportunityId: input.jobOpportunityId,
          companyTargetId: input.companyTargetId,
        },
      })
      .catch((err: unknown) => {
        if ((err as { code?: string }).code === 'P2002') {
          throw new ConflictException('an application for this job opportunity already exists');
        }
        throw err;
      });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'application.created',
      entityType: 'Application',
      entityId: application.id,
      after: { targetType: application.targetType },
    });

    return application;
  }

  async updateStage(id: string, input: UpdateStageInput, client: ClientName) {
    const application = await this.get(id);
    const updated = await this.prisma.application.update({
      where: { id },
      data: { stage: input.stage },
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'application.stage_changed',
      entityType: 'Application',
      entityId: id,
      before: { stage: application.stage },
      after: { stage: updated.stage },
    });

    return updated;
  }

  // RULE-012: el historial no se infiere, se lee de los CommunicationEvent
  // reales de los OutreachDraft que apuntan al mismo target que esta
  // Application — nunca una FK propia que pudiera desincronizarse.
  async history(id: string) {
    const application = await this.get(id);
    const drafts = await this.prisma.outreachDraft.findMany({
      where: {
        jobOpportunityId: application.jobOpportunityId,
        companyTargetId: application.companyTargetId,
      },
      include: { events: { orderBy: { occurredAt: 'asc' } } },
    });
    return drafts.flatMap((d) => d.events);
  }

  // Llamado por CommunicationsService.send() tras un SENT real (REQ-017);
  // si no hay Application para ese target, no hace nada (crearla sigue
  // siendo una decisión explícita de la persona, no automática).
  async advanceOnSend(jobOpportunityId: string | null, companyTargetId: string | null) {
    const application = await this.prisma.application.findFirst({
      where: { jobOpportunityId, companyTargetId, stage: 'PREPARING' },
    });
    if (!application) return null;

    const updated = await this.prisma.application.update({
      where: { id: application.id },
      data: { stage: 'SENT' },
    });

    await this.audit.record({
      actorType: 'SYSTEM',
      action: 'application.stage_changed',
      entityType: 'Application',
      entityId: application.id,
      before: { stage: 'PREPARING' },
      after: { stage: 'SENT', reason: 'communication.sent' },
    });

    return updated;
  }
}
