import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { CreateScoringConfigInput } from './scoring-config.schemas.js';

@Injectable()
export class ScoringConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getActive() {
    const config = await this.prisma.scoringConfig.findFirst({ where: { active: true } });
    if (!config) throw new NotFoundException('no active scoring config — create one first');
    return config;
  }

  async listVersions() {
    return this.prisma.scoringConfig.findMany({ orderBy: { version: 'desc' } });
  }

  // DEC-008: cada cambio crea una versión nueva (nunca se edita una
  // existente), desactiva la anterior y marca como desfasadas (`stale`)
  // todas las evaluaciones que usaron la versión saliente.
  async createVersion(input: CreateScoringConfigInput, client: ClientName) {
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.scoringConfig.findFirst({ where: { active: true } });
      if (previous) {
        await tx.scoringConfig.update({ where: { id: previous.id }, data: { active: false } });
        await tx.opportunityAssessment.updateMany({
          where: { scoringConfigId: previous.id },
          data: { stale: true },
        });
      }

      const config = await tx.scoringConfig.create({
        data: {
          criteria: input.criteria as unknown as Prisma.InputJsonValue,
          disqualifyingCriteria: input.disqualifyingCriteria as unknown as Prisma.InputJsonValue,
          threshold: input.threshold,
          aiExplanationEnabled: input.aiExplanationEnabled,
          active: true,
        },
      });

      await this.audit.record({
        actorType: 'PERSON',
        actorId: client,
        action: 'scoring_config.version_created',
        entityType: 'ScoringConfig',
        entityId: config.id,
        before: previous ? { previousVersion: previous.version } : undefined,
        after: { version: config.version },
      });

      return config;
    });
  }
}
