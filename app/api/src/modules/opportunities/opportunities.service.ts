import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import type {
  CreateManualOpportunityInput,
  CreateOpportunityInput,
  ListOpportunitiesQuery,
} from './opportunities.schemas.js';
import { MANUAL_SOURCE_DEFINITION, MANUAL_SOURCE_NAME, manualOfferHash, manualOfferUrl } from './manual-offer.js';

// 'system': el worker de descubrimiento ingiere sin que una persona o el
// plugin lo pidan en el momento (RULE-027: fallo aislado por fuente).
export type IngestActor = ClientName | 'system';

export const STALE_AFTER_DAYS = 7; // RULE-006, decidido en DEC/RULE-006 para el MVP.

function actorTypeFor(client: IngestActor) {
  if (client === 'plugin') return 'AGENT' as const;
  if (client === 'system') return 'SYSTEM' as const;
  return 'PERSON' as const;
}

@Injectable()
export class OpportunitiesService {
  private readonly logger = new Logger(OpportunitiesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly assessments: AssessmentsService,
  ) {}

  async list(query: ListOpportunitiesQuery) {
    const opportunities = await this.prisma.jobOpportunity.findMany({
      where: {
        certainty: query.certainty,
        lifecycle: query.lifecycle,
        ...(query.q
          ? {
              OR: [
                { title: { contains: query.q, mode: 'insensitive' as const } },
                { company: { name: { contains: query.q, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      include: {
        company: true,
        source: true,
        ...(query.sort === 'score'
          ? { assessments: { orderBy: { createdAt: 'desc' as const }, take: 1 } }
          : {}),
      },
      orderBy: { detectedAt: 'desc' },
      ...(query.limit && query.sort !== 'score' ? { take: query.limit } : {}),
    });

    if (query.sort !== 'score') return opportunities;

    // Sin assessment todavía (p. ej. sin ScoringConfig activo) va al final,
    // no se descarta: sigue siendo una oportunidad real.
    const sorted = [...opportunities].sort((a, b) => {
      const scoreA = 'assessments' in a ? (a.assessments[0]?.score ?? -1) : -1;
      const scoreB = 'assessments' in b ? (b.assessments[0]?.score ?? -1) : -1;
      return scoreB - scoreA;
    });
    return query.limit ? sorted.slice(0, query.limit) : sorted;
  }

  async get(id: string) {
    const opportunity = await this.prisma.jobOpportunity.findUnique({
      where: { id },
      include: { company: true },
    });
    if (!opportunity) throw new NotFoundException('opportunity not found');
    return opportunity;
  }

  // Reconcilia la empresa (RULE-013) y deduplica por URL canónica dentro de
  // esa empresa; si ya existe, la marca como duplicada en vez de repetirla.
  async ingest(input: CreateOpportunityInput, client: IngestActor) {
    const { opportunity } = await this.ingestForDiscovery(input, client);
    return opportunity;
  }

  // Igual que ingest(), pero además dice si fue alta nueva o solo
  // reverificación de una ya conocida — lo necesita el worker de
  // descubrimiento para contar newCount/updatedCount en el DiscoveryRun.
  async ingestForDiscovery(input: CreateOpportunityInput, client: IngestActor) {
    const company = await this.companies.findOrCreate(input.company, client);

    const existing = await this.prisma.jobOpportunity.findUnique({
      where: { companyId_originalUrl: { companyId: company.id, originalUrl: input.originalUrl } },
    });
    if (existing) {
      const updated = await this.prisma.jobOpportunity.update({
        where: { id: existing.id },
        data: { lastVerifiedAt: new Date() },
      });
      return { opportunity: updated, created: false };
    }

    const { company: _company, ...opportunityData } = input;
    void _company;
    const opportunity = await this.prisma.jobOpportunity.create({
      data: {
        ...opportunityData,
        companyId: company.id,
        lifecycle: 'NORMALIZED',
        certainty: 'INSUFFICIENT_INFO',
      },
    });

    await this.audit.record({
      actorType: actorTypeFor(client),
      actorId: client,
      action: 'opportunity.ingested',
      entityType: 'JobOpportunity',
      entityId: opportunity.id,
      after: { title: opportunity.title, companyId: company.id },
    });

    // Auto-assessment: una oportunidad recién detectada ya aparece con su
    // encaje calculado, sin esperar a que alguien pulse "Evaluar". Best
    // effort: si todavía no hay ScoringConfig activo, la ingesta no debe
    // fallar por eso (queda sin assessment hasta que exista uno).
    try {
      await this.assessments.create({ targetType: 'JOB_OPPORTUNITY', targetId: opportunity.id }, client);
    } catch (err) {
      this.logger.warn(`auto-assessment omitido para ${opportunity.id}: ${(err as Error).message}`);
    }

    return { opportunity, created: true };
  }

  // Oferta pegada o adjunta (DEC-105). Dedupe: misma URL, o (sin URL) mismo
  // hash del contenido, que se guarda como URL sintética `manual:<hash>`
  // (originalUrl es NOT NULL). Si ya existe, la devuelve con created:false.
  async createManual(input: CreateManualOpportunityInput, client: IngestActor) {
    const hash = manualOfferHash(input);
    const contentUrl = manualOfferUrl(hash);
    const originalUrl = input.url ?? contentUrl;
    // Se busca en TODAS las empresas, por la URL dada, la sintética del
    // contenido o el contentHash (la oferta pudo guardarse antes con o sin URL,
    // o con la empresa escrita distinto). Limitación aceptada: las ofertas
    // ingeridas por descubrimiento no tienen contentHash y no se reconocen por contenido.
    const lookup = () =>
      this.prisma.jobOpportunity.findFirst({
        where: {
          OR: [{ originalUrl: { in: input.url ? [input.url, contentUrl] : [contentUrl] } }, { contentHash: hash }],
        },
        orderBy: { detectedAt: 'asc' },
      });

    const existing = await lookup();
    if (existing) return { opportunity: existing, created: false };

    // Upsert: otros flujos (tests, borrados) pueden haber quitado la fuente sembrada.
    const source = await this.prisma.jobSource.upsert({
      where: { name: MANUAL_SOURCE_NAME },
      update: {},
      create: { ...MANUAL_SOURCE_DEFINITION, allowedTriggers: [...MANUAL_SOURCE_DEFINITION.allowedTriggers], purposes: [] },
    });
    const company = await this.companies.findOrCreateByNameOrDomain({ name: input.company }, client);

    let opportunity;
    try {
      opportunity = await this.prisma.jobOpportunity.create({
        data: {
          sourceId: source.id,
          companyId: company.id,
          title: input.title,
          description: input.description,
          location: input.location,
          originalUrl,
          contentHash: hash,
          lifecycle: 'NORMALIZED',
          certainty: 'INSUFFICIENT_INFO',
        },
      });
    } catch (err) {
      // Carrera: otra petición creó la misma (companyId, originalUrl) entre la búsqueda y el alta.
      if ((err as { code?: string }).code !== 'P2002') throw err;
      const winner = await lookup();
      if (!winner) throw err;
      return { opportunity: winner, created: false };
    }

    await this.audit.record({
      actorType: actorTypeFor(client),
      actorId: client,
      action: 'opportunity.created_manual',
      entityType: 'JobOpportunity',
      entityId: opportunity.id,
      after: { title: opportunity.title, companyId: company.id, hasUrl: Boolean(input.url) },
    });

    try {
      await this.assessments.create({ targetType: 'JOB_OPPORTUNITY', targetId: opportunity.id }, client);
    } catch (err) {
      this.logger.warn(`auto-assessment omitido para ${opportunity.id}: ${(err as Error).message}`);
    }

    return { opportunity, created: true };
  }

  // Alguien (persona o agente) comprueba la vacante AHORA mismo: sigue
  // vigente, se reinicia el reloj de los N días.
  async verify(id: string, client: ClientName) {
    const opportunity = await this.get(id);
    const updated = await this.prisma.jobOpportunity.update({
      where: { id },
      data: { lastVerifiedAt: new Date(), lifecycle: 'VERIFIED_ACTIVE', certainty: 'VERIFIED_VACANCY' },
    });

    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'opportunity.verified',
      entityType: 'JobOpportunity',
      entityId: id,
      before: { lifecycle: opportunity.lifecycle },
      after: { lifecycle: updated.lifecycle },
    });

    return updated;
  }

  // RULE-006: nadie la reverificó en N días -> pasa a OUTDATED por omisión.
  // Lo llama hoy un test/endpoint manual; en producción lo dispara un cron
  // (DEC-023, lo determinista va en el backend) — ese cron no es este slice.
  async sweepStale() {
    const threshold = new Date(Date.now() - STALE_AFTER_DAYS * 24 * 60 * 60 * 1000);
    const result = await this.prisma.jobOpportunity.updateMany({
      where: {
        lifecycle: { in: ['VERIFIED_ACTIVE', 'NORMALIZED', 'DETECTED'] },
        lastVerifiedAt: { lt: threshold },
      },
      data: { lifecycle: 'OUTDATED', certainty: 'OUTDATED' },
    });

    if (result.count > 0) {
      await this.audit.record({
        actorType: 'SYSTEM',
        action: 'opportunity.swept_stale',
        entityType: 'JobOpportunity',
        entityId: 'bulk',
        after: { count: result.count, thresholdDays: STALE_AFTER_DAYS },
      });
    }

    return result;
  }
}
