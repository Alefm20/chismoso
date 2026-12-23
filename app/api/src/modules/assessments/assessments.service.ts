import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { ScoringConfigService } from '../scoring-config/scoring-config.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  computeScore,
  type CandidateSkills,
  type CompanyTargetFacts,
  type JobOpportunityFacts,
} from './scoring.engine.js';
import type {
  CreateAssessmentInput,
  ListAssessmentsQuery,
  SetExplanationInput,
} from './assessments.schemas.js';

const CONFIDENCE_TO_SCORE: Record<string, number> = { LOW: 0.33, MEDIUM: 0.66, HIGH: 1 };

export type AssessActor = ClientName | 'system';

function actorTypeFor(client: AssessActor) {
  if (client === 'plugin') return 'AGENT' as const;
  if (client === 'system') return 'SYSTEM' as const;
  return 'PERSON' as const;
}

@Injectable()
export class AssessmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly scoringConfig: ScoringConfigService,
  ) {}

  async list(query: ListAssessmentsQuery) {
    return this.prisma.opportunityAssessment.findMany({
      where: {
        targetType: query.targetType,
        ...(query.targetId
          ? query.targetType === 'COMPANY_TARGET'
            ? { companyTargetId: query.targetId }
            : { jobOpportunityId: query.targetId }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(id: string) {
    const assessment = await this.prisma.opportunityAssessment.findUnique({ where: { id } });
    if (!assessment) throw new NotFoundException('assessment not found');
    return assessment;
  }

  private async buildCandidateSkills(): Promise<CandidateSkills> {
    const profile = await this.prisma.candidateProfile.findFirst();
    if (!profile) {
      return { confirmedTechnologies: [], confirmedFactIdsByTech: {}, preferredLocations: [] };
    }

    const facts = await this.prisma.professionalFact.findMany({
      where: { profileId: profile.id, status: 'CONFIRMED', kind: { in: ['TECHNOLOGY', 'SKILL'] } },
    });
    const confirmedFactIdsByTech: Record<string, string> = {};
    for (const f of facts) confirmedFactIdsByTech[f.content.trim().toLowerCase()] = f.id;

    const preference = await this.prisma.jobPreference.findUnique({
      where: { profileId: profile.id },
    });
    const data = (preference?.data as Record<string, unknown>) ?? {};

    return {
      confirmedTechnologies: facts.map((f) => f.content),
      confirmedFactIdsByTech,
      preferredModality: typeof data.modality === 'string' ? data.modality : undefined,
      preferredLocations: Array.isArray(data.locations) ? (data.locations as string[]) : [],
      preferredSalaryMin: typeof data.salaryMin === 'number' ? data.salaryMin : undefined,
    };
  }

  async create(input: CreateAssessmentInput, client: AssessActor) {
    const config = await this.scoringConfig.getActive();
    const criteria = config.criteria as unknown as Array<{ key: string; label: string; weight: number }>;
    const disqualifyingCriteria =
      (config.disqualifyingCriteria as unknown as Array<{ key: string; label: string }>) ?? [];
    const candidate = await this.buildCandidateSkills();

    let opportunityFacts: JobOpportunityFacts | undefined;
    let companyTargetFacts: CompanyTargetFacts | undefined;

    if (input.targetType === 'JOB_OPPORTUNITY') {
      const opportunity = await this.prisma.jobOpportunity.findUnique({
        where: { id: input.targetId },
      });
      if (!opportunity) throw new NotFoundException('opportunity not found');
      opportunityFacts = {
        technologies: opportunity.technologies,
        modality: opportunity.modality,
        location: opportunity.location,
        salaryMin: opportunity.salaryMin,
      };
    } else {
      const target = await this.prisma.companyTarget.findUnique({
        where: { id: input.targetId },
        include: { company: { include: { hiringSignals: true } } },
      });
      if (!target) throw new NotFoundException('company target not found');
      const signals = target.company.hiringSignals;
      companyTargetFacts = {
        hiringSignalCount: signals.length,
        averageSignalConfidence: signals.length
          ? signals.reduce((sum, s) => sum + (CONFIDENCE_TO_SCORE[s.confidence] ?? 0), 0) /
            signals.length
          : 0,
      };
    }

    const result = computeScore(
      criteria,
      disqualifyingCriteria,
      candidate,
      opportunityFacts,
      companyTargetFacts,
    );

    const assessment = await this.prisma.opportunityAssessment.create({
      data: {
        targetType: input.targetType,
        jobOpportunityId: input.targetType === 'JOB_OPPORTUNITY' ? input.targetId : undefined,
        companyTargetId: input.targetType === 'COMPANY_TARGET' ? input.targetId : undefined,
        scoringConfigId: config.id,
        score: result.score,
        disqualified: result.disqualified,
        breakdown: result.breakdown as unknown as Prisma.InputJsonValue,
        factIds: result.factIds,
      },
    });

    await this.audit.record({
      actorType: actorTypeFor(client),
      actorId: client,
      action: 'assessment.created',
      entityType: 'OpportunityAssessment',
      entityId: assessment.id,
      after: { score: assessment.score, disqualified: assessment.disqualified },
    });

    return assessment;
  }

  // DEC-008: la IA explica, nunca cambia la nota — este endpoint solo
  // adjunta texto, generado por un agente futuro fuera de este slice.
  async setExplanation(id: string, input: SetExplanationInput, client: ClientName) {
    const existing = await this.get(id);
    if (existing.explanation) {
      throw new BadRequestException('explanation already set for this assessment');
    }
    const updated = await this.prisma.opportunityAssessment.update({
      where: { id },
      data: { explanation: input.explanation },
    });
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'assessment.explanation_set',
      entityType: 'OpportunityAssessment',
      entityId: id,
    });
    return updated;
  }
}
