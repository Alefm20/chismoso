import { Injectable, Logger } from '@nestjs/common';
import { SystemSettingsService } from '../../core/system-settings/system-settings.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import type { ClientName } from '../../core/auth/client-key.guard.js';
import { Prisma } from '../../generated/prisma/client.js';
import { normalizeUrl } from './url.js';
import { COMPANY_TARGETS_MAP_MAX_POINTS } from './company-targets.schemas.js';
import {
  PROSPECT_SCORE_MAX,
  type ProspectCriterion,
  type ProspectScoreBreakdown,
  type ScoreRationale,
  buildScoreRationale,
  classifyProspect,
  nextCertainty,
  normalizeBreakdown,
  prospectScoreTotal,
} from './prospect-score.js';
import type {
  CompanyResearchInput,
  CreateCompanyTargetInput,
  ListCompanyTargetsQuery,
  MapCompanyTargetsQuery,
  UpdateCompanyTargetInput,
} from './company-targets.schemas.js';

// Lo que necesita la tabla de Empresas en una sola respuesta (sin N+1 desde
// el front): la empresa con sus contactos y señales, y el último assessment.
const listInclude = {
  company: {
    include: {
      contacts: { orderBy: { createdAt: 'asc' } },
      hiringSignals: { orderBy: { date: 'desc' } },
    },
  },
  assessments: { orderBy: { createdAt: 'desc' }, take: 1 },
} satisfies Prisma.CompanyTargetInclude;

@Injectable()
export class CompanyTargetsService {
  private readonly logger = new Logger(CompanyTargetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly assessments: AssessmentsService,
    private readonly companies: CompaniesService,
    // AC14: parada de emergencia.
    private readonly settings: SystemSettingsService,
  ) {}

  async list(query: ListCompanyTargetsQuery) {
    const where = await this.buildWhere(query);
    const { page, pageSize } = query;
    const skip = (page - 1) * pageSize;

    const orderBy: Prisma.CompanyTargetOrderByWithRelationInput[] =
      query.sort === 'name'
        ? [{ company: { name: 'asc' } }, { id: 'asc' }]
        : query.sort === 'createdAt'
          ? [{ createdAt: 'desc' }, { id: 'asc' }]
          : [{ priority: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];

    if (query.sort === 'score' || query.classification) {
      // El encaje efectivo (effectiveScore) depende del último assessment y
      // del desglose: no se expresa en SQL con Prisma, así que la ordenación
      // por score y el filtro de clasificación se hacen en memoria sobre los
      // ids filtrados y se pagina sobre ese resultado.
      const rows = await this.prisma.companyTarget.findMany({
        where,
        orderBy,
        select: {
          id: true,
          fitScore: true,
          scoreBreakdown: true,
          priority: true,
          assessments: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { score: true },
          },
        },
      });
      let matching = rows.map((r) => ({ ...r, score: effectiveScore(r) }));
      if (query.classification)
        matching = matching.filter(
          (r) => classifyProspect(r.score) === query.classification,
        );
      if (query.sort === 'score')
        matching.sort(
          (a, b) =>
            (b.score ?? -1) - (a.score ?? -1) || b.priority - a.priority,
        );
      const pageIds = matching.slice(skip, skip + pageSize).map((r) => r.id);
      const items = await this.prisma.companyTarget.findMany({
        where: { id: { in: pageIds } },
        include: listInclude,
      });
      const byId = new Map(items.map((t) => [t.id, t]));
      return {
        items: pageIds.map((id) => withScore(byId.get(id)!)),
        total: matching.length,
        page,
        pageSize,
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.companyTarget.findMany({
        where,
        include: listInclude,
        orderBy,
        skip,
        take: pageSize,
      }),
      this.prisma.companyTarget.count({ where }),
    ]);
    return { items: items.map(withScore), total, page, pageSize };
  }

  // Detalle de un target con lo mismo que la lista (contactos, señales, score).
  async get(id: string) {
    const target = await this.prisma.companyTarget.findUniqueOrThrow({
      where: { id },
      include: listInclude,
    });
    const [withEv] = await this.withEvidence([withScore(target)]);
    return withEv;
  }

  // Evidence es polimórfica (sin relación Prisma): una consulta por página.
  private async withEvidence<T extends { id: string }>(targets: T[]) {
    if (targets.length === 0) return [];
    const rows = await this.prisma.evidence.findMany({
      where: {
        entityType: 'CompanyTarget',
        entityId: { in: targets.map((t) => t.id) },
      },
      orderBy: [{ retrievedAt: 'asc' }, { createdAt: 'asc' }],
    });
    return targets.map((t) => ({
      ...t,
      evidence: rows.filter((e) => e.entityId === t.id),
    }));
  }

  // Añade evidencia, contactos (sin duplicar valor por empresa) y puntuación
  // a un target existente, en una transacción.
  async research(id: string, input: CompanyResearchInput, client: ClientName) {
    if (client === 'plugin')
      await this.settings.assertEffectsAllowed('company_target.research', {
        type: 'AGENT',
        id: client,
      });
    const { research } = splitResearch(input);
    const { before, target, added, certainty } = await this.prisma.$transaction(
      async (tx) => {
        const before = await tx.companyTarget.findUniqueOrThrow({
          where: { id },
        });
        await tx.companyTarget.update({
          where: { id },
          data: researchData(research),
        });
        const added = await applyResearch(tx, id, before.companyId, research);
        const certainty = await deriveCertainty(tx, id, before.companyId);
        const target = await tx.companyTarget.findUniqueOrThrow({ where: { id } });
        return { before, target, added, certainty };
      },
    );
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'company_target.researched',
      entityType: 'CompanyTarget',
      entityId: id,
      before: {
        fitScore: before.fitScore,
        scoreBreakdown: before.scoreBreakdown,
        needKind: before.needKind,
        confidence: before.confidence,
      },
      after: {
        fitScore: target.fitScore,
        scoreBreakdown: target.scoreBreakdown,
        needKind: target.needKind,
        confidence: target.confidence,
        ...added,
      },
    });
    await this.auditCertainty(id, certainty);
    return this.withResearchRefs(target);
  }

  // S4: ids de la evidencia y los contactos del target (nuevos y existentes), para que el agente
  // pueda citarlos en prepare_outreach_email sin inventarlos.
  private async withResearchRefs<T extends { id: string; companyId: string }>(target: T) {
    const [evidence, contacts] = await Promise.all([
      this.prisma.evidence.findMany({
        where: { entityType: 'CompanyTarget', entityId: target.id },
        select: { id: true, url: true, type: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.contactChannel.findMany({
        where: { companyId: target.companyId },
        select: { id: true, type: true, value: true, personName: true, role: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return { ...target, evidence, contacts };
  }

  // Mapa: todo el conjunto filtrado en una respuesta ligera (sin contactos ni
  // señales completos). Una sola consulta con los filtros de texto/relaciones;
  // los filtros multi-valor, score y bbox se aplican en memoria para que cada
  // faceta de enum se cuente sin su propio filtro (así se ven las alternativas).
  async map(query: MapCompanyTargetsQuery) {
    const technologies = query.technologies?.map((t) => t.toLowerCase());
    let technologyIds: string[] | undefined;
    if (technologies?.length) {
      const found = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT c.id FROM "Company" c
        WHERE EXISTS (SELECT 1 FROM unnest(c.technologies) t WHERE lower(t) = ANY(${technologies}::text[]))`;
      technologyIds = found.map((r) => r.id);
    }
    const base = buildWhere(
      {
        industry: query.industry,
        country: query.country,
        city: query.city,
        q: query.q,
      } as ListCompanyTargetsQuery,
      technologyIds,
    );
    const baseCompany = base.company as Prisma.CompanyWhereInput;
    const where: Prisma.CompanyTargetWhereInput = {
      ...base,
      company: {
        ...baseCompany,
        ...(query.hasSignals !== undefined
          ? { hiringSignals: query.hasSignals ? { some: {} } : { none: {} } }
          : {}),
        ...(query.hasContacts !== undefined
          ? { contacts: query.hasContacts ? { some: {} } : { none: {} } }
          : {}),
      },
    };

    const rows = await this.prisma.companyTarget.findMany({
      where,
      select: {
        id: true,
        companyId: true,
        status: true,
        relationship: true,
        certainty: true,
        path: true,
        discoveredBy: true,
        priority: true,
        fitScore: true,
        scoreBreakdown: true,
        assessments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { score: true },
        },
        company: {
          select: {
            name: true,
            lat: true,
            lng: true,
            industry: true,
            city: true,
            country: true,
            technologies: true,
            _count: { select: { contacts: true, hiringSignals: true } },
            contacts: {
              where: { type: 'EMAIL' },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
    });

    const all = rows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      name: r.company.name,
      lat: r.company.lat,
      lng: r.company.lng,
      status: r.status,
      relationship: r.relationship,
      certainty: r.certainty,
      path: r.path,
      discoveredBy: r.discoveredBy,
      priority: r.priority,
      score: effectiveScore(r),
      industry: r.company.industry,
      city: r.company.city,
      country: r.company.country,
      technologies: r.company.technologies,
      contactsCount: r.company._count.contacts,
      signalsCount: r.company._count.hiringSignals,
      hasEmail: r.company.contacts.length > 0,
    }));

    type Point = (typeof all)[number];
    type EnumDim =
      'status' | 'relationship' | 'certainty' | 'path' | 'discoveredBy';
    const dims: EnumDim[] = [
      'status',
      'relationship',
      'certainty',
      'path',
      'discoveredBy',
    ];
    const passes = (p: Point, skip?: EnumDim) => {
      for (const d of dims) {
        const allowed = query[d] as string[] | undefined;
        if (d !== skip && allowed?.length && !allowed.includes(p[d]))
          return false;
      }
      if (
        query.scoreMin !== undefined &&
        (p.score === null || p.score < query.scoreMin)
      )
        return false;
      if (
        query.scoreMax !== undefined &&
        (p.score === null || p.score > query.scoreMax)
      )
        return false;
      return true;
    };
    const tally = (values: (string | null)[], limit?: number) => {
      const counts = new Map<string, number>();
      for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
      const list = [...counts].map(([value, count]) => ({ value, count }));
      list.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
      return limit ? list.slice(0, limit) : list;
    };

    const matching = all.filter((p) => passes(p));
    const located = matching.filter(
      (p): p is Point & { lat: number; lng: number } =>
        p.lat !== null && p.lng !== null,
    );
    const { bbox } = query;
    const inView = bbox
      ? located.filter(
          (p) =>
            p.lng >= bbox.minLng &&
            p.lng <= bbox.maxLng &&
            p.lat >= bbox.minLat &&
            p.lat <= bbox.maxLat,
        )
      : located;
    const truncated = inView.length > COMPANY_TARGETS_MAP_MAX_POINTS;
    const items = inView
      .slice()
      .sort(
        (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.priority - a.priority,
      )
      .slice(0, COMPANY_TARGETS_MAP_MAX_POINTS);

    const facets = {
      status: tally(
        all.filter((p) => passes(p, 'status')).map((p) => p.status),
      ),
      relationship: tally(
        all.filter((p) => passes(p, 'relationship')).map((p) => p.relationship),
      ),
      certainty: tally(
        all.filter((p) => passes(p, 'certainty')).map((p) => p.certainty),
      ),
      path: tally(all.filter((p) => passes(p, 'path')).map((p) => p.path)),
      discoveredBy: tally(
        all.filter((p) => passes(p, 'discoveredBy')).map((p) => p.discoveredBy),
      ),
      industry: tally(
        matching.map((p) => p.industry),
        30,
      ),
      country: tally(
        matching.map((p) => p.country),
        30,
      ),
      city: tally(
        matching.map((p) => p.city),
        30,
      ),
      technologies: tally(
        matching.flatMap((p) => p.technologies),
        30,
      ),
    };

    return {
      items,
      total: matching.length,
      withoutLocation: matching.length - located.length,
      inView: inView.length,
      truncated,
      facets,
    };
  }

  // 'system': alta desde el worker de descubrimiento (vía OSM).
  async create(input: CreateCompanyTargetInput, client: ClientName | 'system') {
    if (client === 'plugin')
      await this.settings.assertEffectsAllowed('company_target.create', {
        type: 'AGENT',
        id: client,
      });
    const { company: companyInput, companyId: givenCompanyId, ...all } = input;
    const { research, rest } = splitResearch(all);
    const isManual = Boolean(companyInput);
    const companyId =
      givenCompanyId ??
      (await this.companies.findOrCreateByNameOrDomain(companyInput!, client))
        .id;

    // Target, evidencia y contactos en una sola transacción.
    const { target, added, certainty } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.companyTarget.create({
        data: {
          ...rest,
          ...researchData(research),
          companyId,
          path: rest.path ?? 'MANUAL',
          ...(rest.discoveredBy
            ? {}
            : isManual || !rest.path
              ? { discoveredBy: 'MANUAL' }
              : {}),
        },
      });
      const added = await applyResearch(tx, created.id, companyId, research);
      const certainty = await deriveCertainty(tx, created.id, companyId);
      const target = await tx.companyTarget.findUniqueOrThrow({ where: { id: created.id } });
      return { target, added, certainty };
    });
    await this.audit.record({
      actorType:
        client === 'plugin'
          ? 'AGENT'
          : client === 'system'
            ? 'SYSTEM'
            : 'PERSON',
      actorId: client,
      action: 'company_target.created',
      entityType: 'CompanyTarget',
      entityId: target.id,
      after: {
        companyId: target.companyId,
        path: target.path,
        relationship: target.relationship,
        discoveredBy: target.discoveredBy,
        fitScore: target.fitScore,
        ...(target.researchedAt
          ? {
              scoreBreakdown: target.scoreBreakdown,
              needKind: target.needKind,
              confidence: target.confidence,
              ...added,
            }
          : {}),
      },
    });
    await this.auditCertainty(target.id, certainty);

    // Auto-assessment: igual que con JobOpportunity, el tab "Company" muestra
    // encaje ya calculado desde que el sistema detecta el target. Best
    // effort: sin ScoringConfig activo todavía, no debe fallar la creación.
    try {
      const assessment = await this.assessments.create(
        { targetType: 'COMPANY_TARGET', targetId: target.id },
        client,
      );
      // Con desglose de prospección, fitScore es su suma: no se pisa.
      if (typeof assessment?.score === 'number' && !target.scoreBreakdown) {
        const scored = await this.prisma.companyTarget.update({
          where: { id: target.id },
          data: { fitScore: assessment.score },
        });
        // El `after` del alta no incluye el encaje calculado después: se
        // registra el cambio de fitScore como evento propio.
        await this.audit.record({
          actorType: 'SYSTEM',
          actorId: client,
          action: 'company_target.scored',
          entityType: 'CompanyTarget',
          entityId: target.id,
          before: { fitScore: target.fitScore },
          after: { fitScore: scored.fitScore },
        });
        return this.withResearchRefs(scored);
      }
    } catch (err) {
      this.logger.warn(
        `auto-assessment omitido para ${target.id}: ${(err as Error).message}`,
      );
    }

    return this.withResearchRefs(target);
  }

  // R1 · P5: subida de certeza derivada de la evidencia (regla del sistema).
  private async auditCertainty(id: string, change: CertaintyChange | null) {
    if (!change) return;
    await this.audit.record({
      ...CERTAINTY_ACTOR,
      action: 'company_target.certainty_derived',
      entityType: 'CompanyTarget',
      entityId: id,
      before: { certainty: change.before },
      after: { certainty: change.after, ...change.basis },
    });
  }

  // Si nada cambia respecto a lo guardado, devuelve el target sin escribir
  // ni auditar.
  async update(
    id: string,
    input: UpdateCompanyTargetInput,
    client: ClientName,
  ) {
    const before = await this.prisma.companyTarget.findUniqueOrThrow({
      where: { id },
    });
    const changed = (
      Object.keys(input) as (keyof UpdateCompanyTargetInput)[]
    ).filter((k) => (before[k] ?? null) !== (input[k] ?? null));
    if (changed.length === 0) return before;
    const target = await this.prisma.companyTarget.update({
      where: { id },
      data: Object.fromEntries(changed.map((k) => [k, input[k]])),
    });
    await this.audit.record({
      actorType: client === 'plugin' ? 'AGENT' : 'PERSON',
      actorId: client,
      action: 'company_target.updated',
      entityType: 'CompanyTarget',
      entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])),
      after: Object.fromEntries(changed.map((k) => [k, target[k] ?? null])),
    });
    return target;
  }

  // Tecnologías sin distinguir mayúsculas: Prisma no tiene `hasSome`
  // insensible, así que se resuelven antes los ids de Company por SQL.
  private async buildWhere(query: ListCompanyTargetsQuery) {
    const technologies = query.technologies?.map((t) => t.toLowerCase());
    let technologyIds: string[] | undefined;
    if (technologies?.length) {
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM "Company" c
      WHERE EXISTS (SELECT 1 FROM unnest(c.technologies) t WHERE lower(t) = ANY(${technologies}::text[]))`;
      technologyIds = rows.map((r) => r.id);
    }
    // `search` también busca por contenido dentro del array de tecnologías
    // (parcial, sin mayúsculas, comodines escapados): ids por SQL que entran
    // como una rama más del OR de Prisma.
    let searchTechnologyIds: string[] | undefined;
    if (query.search) {
      const pattern = `%${escapeLike(query.search)}%`;
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT c.id FROM "Company" c
      WHERE EXISTS (SELECT 1 FROM unnest(c.technologies) t WHERE t ILIKE ${pattern})`;
      searchTechnologyIds = rows.map((r) => r.id);
    }
    return buildWhere(query, technologyIds, searchTechnologyIds);
  }
}

type ListedTarget = Prisma.CompanyTargetGetPayload<{
  include: typeof listInclude;
}>;

// `score`: encaje mostrado en la tabla (último assessment o fitScore; con
// desglose de prospección manda fitScore, que es su suma). `classification`
// se deriva en lectura (85+/70+/50+/<50).
function withScore(target: ListedTarget) {
  const score = effectiveScore(target);
  return { ...target, score, classification: classifyProspect(score) };
}

// Regla única del encaje (tabla, ficha, filtro de clasificación, orden por
// score y mapa): con desglose de prospección manda fitScore (su suma); sin
// él, el último assessment y, si no hay, fitScore.
export function effectiveScore(target: {
  fitScore: number | null;
  scoreBreakdown: Prisma.JsonValue | null;
  assessments: { score: number }[];
}): number | null {
  if (target.scoreBreakdown !== null) return target.fitScore;
  return target.assessments[0]?.score ?? target.fitScore ?? null;
}

type ResearchInput = CompanyResearchInput;

// Separa los campos de investigación del resto del alta.
function splitResearch<T extends Partial<ResearchInput>>(input: T) {
  const {
    scoreBreakdown,
    scoreRationale,
    need,
    offer,
    fitRationale,
    confidence,
    needKind,
    district,
    metroArea,
    evidence,
    contacts,
    ...rest
  } = input;
  const research: Partial<ResearchInput> = {
    scoreBreakdown,
    scoreRationale,
    need,
    offer,
    fitRationale,
    confidence,
    needKind,
    district,
    metroArea,
    evidence,
    contacts,
  };
  return { research, rest };
}

// Columnas de texto del target. El desglose, fitScore y el motivo los escribe
// applyResearch (R1): necesitan la zona y los contactos ya guardados.
export function researchData(r: Partial<ResearchInput>) {
  const hasResearch = Object.values(r).some((v) => v !== undefined);
  return {
    ...(r.need !== undefined ? { need: r.need } : {}),
    ...(r.offer !== undefined ? { offer: r.offer } : {}),
    ...(r.fitRationale !== undefined ? { fitRationale: r.fitRationale } : {}),
    ...(r.confidence ? { confidence: r.confidence } : {}),
    ...(r.needKind ? { needKind: r.needKind } : {}),
    ...(hasResearch ? { researchedAt: new Date() } : {}),
  };
}

// Evidencia (entityType 'CompanyTarget'), contactos sin duplicar valor por
// empresa (sin distinguir mayúsculas) y zona de la empresa.
export async function applyResearch(
  tx: Prisma.TransactionClient,
  targetId: string,
  companyId: string,
  r: Partial<ResearchInput>,
) {
  if (r.district !== undefined || r.metroArea !== undefined) {
    await tx.company.update({
      where: { id: companyId },
      data: {
        ...(r.district !== undefined ? { district: r.district } : {}),
        ...(r.metroArea !== undefined ? { metroArea: r.metroArea } : {}),
      },
    });
  }
  const retrievedAt = new Date();
  // R1 · P6: sin duplicar misma url normalizada + mismo excerpt en el target.
  const evidenceKey = (e: { url: string; excerpt: string }) =>
    `${normalizeUrl(e.url) ?? e.url}\n${e.excerpt.trim()}`;
  const newEvidence: NonNullable<ResearchInput['evidence']> = [];
  if (r.evidence?.length) {
    const existing = await tx.evidence.findMany({
      where: { entityType: 'CompanyTarget', entityId: targetId },
      select: { url: true, excerpt: true },
    });
    const seen = new Set(existing.map(evidenceKey));
    for (const e of r.evidence) {
      const key = evidenceKey(e);
      if (seen.has(key)) continue;
      seen.add(key);
      newEvidence.push(e);
    }
  }
  if (newEvidence.length) {
    await tx.evidence.createMany({
      data: newEvidence.map((e) => ({
        entityType: 'CompanyTarget',
        entityId: targetId,
        url: e.url,
        excerpt: e.excerpt,
        type: e.type,
        retrievedAt,
      })),
    });
  }
  let contactsAdded = 0;
  if (r.contacts?.length) {
    const existing = await tx.contactChannel.findMany({
      where: { companyId },
      select: { value: true },
    });
    const seen = new Set(existing.map((c) => c.value.toLowerCase()));
    for (const c of r.contacts) {
      const key = c.value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      await tx.contactChannel.create({ data: { ...c, companyId } });
      contactsAdded++;
    }
  }
  // R1 · P2/P3: desglose normalizado (contactos y zona ya aplicados) y motivo.
  // Sin desglose nuevo se renormaliza el guardado (needKind, zona o contactos pueden haber cambiado).
  await rescoreTarget(tx, targetId, companyId, r.scoreBreakdown, r.scoreRationale);
  return {
    evidenceAdded: newEvidence.length,
    contactsAdded,
  };
}

type RationaleInput = ResearchInput['scoreRationale'];

/**
 * Escribe desglose normalizado, fitScore y motivo. Con `breakdown` usa los
 * valores del modelo recibidos; sin él, renormaliza el guardado tomando como
 * valor del modelo `scoreRationale.*.modelValue` si existe. Un motivo enviado
 * se fusiona por criterio con el guardado (sustituye reason/evidenceUrls).
 */
export async function rescoreTarget(
  tx: Prisma.TransactionClient,
  targetId: string,
  companyId: string,
  breakdown?: ProspectScoreBreakdown,
  sentRationale?: RationaleInput,
) {
  const target = await tx.companyTarget.findUniqueOrThrow({
    where: { id: targetId },
    select: { needKind: true, scoreBreakdown: true, scoreRationale: true },
  });
  const stored = (target.scoreRationale ?? {}) as ScoreRationale;
  const storedBreakdown = target.scoreBreakdown as ProspectScoreBreakdown | null;
  if (!breakdown && !storedBreakdown) {
    if (!sentRationale) return;
    await tx.companyTarget.update({
      where: { id: targetId },
      data: { scoreRationale: mergeRationale(stored, sentRationale) as Prisma.InputJsonValue },
    });
    return;
  }
  const criteria = Object.keys(PROSPECT_SCORE_MAX) as ProspectCriterion[];
  const model: ProspectScoreBreakdown =
    breakdown ??
    (Object.fromEntries(
      criteria.map((k) => [k, stored[k]?.modelValue ?? storedBreakdown![k]]),
    ) as ProspectScoreBreakdown);
  const company = await tx.company.findUniqueOrThrow({
    where: { id: companyId },
    select: { metroArea: true },
  });
  const contacts = await tx.contactChannel.findMany({
    where: { companyId },
    select: { type: true, sourceUrl: true },
  });
  const normalized = normalizeBreakdown(model, {
    metroArea: company.metroArea,
    needKind: target.needKind,
    contacts,
  });
  // Motivos del modelo: con desglose nuevo, solo lo enviado; si no, lo guardado
  // (sin las entradas que eran solo del servidor) fusionado con lo enviado.
  const modelReasons: RationaleInput = breakdown
    ? sentRationale
    : Object.fromEntries(
        Object.entries(mergeRationale(stored, sentRationale))
          .filter(([, e]) => e && e.reason !== e.serverReason)
          .map(([k, e]) => [k, { reason: e!.reason, evidenceUrls: e!.evidenceUrls }]),
      );
  const rationale = buildScoreRationale(modelReasons, normalized);
  await tx.companyTarget.update({
    where: { id: targetId },
    data: {
      scoreBreakdown: normalized.breakdown,
      fitScore: prospectScoreTotal(normalized.breakdown),
      scoreRationale: rationale ? (rationale as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });
}

function mergeRationale(stored: ScoreRationale, sent: RationaleInput): ScoreRationale {
  const out: ScoreRationale = { ...stored };
  for (const [k, e] of Object.entries(sent ?? {}) as [ProspectCriterion, { reason: string; evidenceUrls: string[] } | undefined][]) {
    if (e) out[k] = { ...stored[k], reason: e.reason, evidenceUrls: e.evidenceUrls };
  }
  return out;
}

export const CERTAINTY_ACTOR = {
  actorType: 'SYSTEM' as const,
  actorId: 'certainty-rule',
};

export interface CertaintyChange {
  before: string;
  after: string;
  basis: { factEvidenceCount: number; needKind: string | null; hasHiringSignals: boolean };
}

// R1 · P5: solo sube desde INSUFFICIENT_INFO (nextCertainty). Devuelve el
// cambio para que el llamador lo audite (actor SYSTEM), o null si no cambia.
export async function deriveCertainty(
  tx: Prisma.TransactionClient,
  targetId: string,
  companyId: string,
): Promise<CertaintyChange | null> {
  const target = await tx.companyTarget.findUniqueOrThrow({
    where: { id: targetId },
    select: { certainty: true, needKind: true },
  });
  if (target.certainty !== 'INSUFFICIENT_INFO') return null;
  // Certeza fijada a mano por la persona (PATCH /company-targets/:id): no se toca.
  const manual = await tx.auditEvent.findMany({
    where: { entityType: 'CompanyTarget', entityId: targetId, action: 'company_target.updated', actorType: 'PERSON' },
    select: { after: true },
  });
  if (manual.some((a) => a.after && typeof a.after === 'object' && 'certainty' in a.after)) return null;
  const facts = await tx.evidence.findMany({
    where: { entityType: 'CompanyTarget', entityId: targetId, type: 'FACT' },
    select: { id: true },
  });
  const signal = await tx.companyHiringSignal.findFirst({
    where: { companyId },
    select: { id: true },
  });
  const basis = {
    factEvidenceCount: facts.length,
    needKind: target.needKind,
    hasHiringSignals: !!signal,
  };
  const after = nextCertainty(target.certainty, basis);
  if (after === target.certainty) return null;
  await tx.companyTarget.update({
    where: { id: targetId },
    data: { certainty: after },
  });
  return { before: target.certainty, after, basis };
}

// Escapa los comodines de LIKE (`\`, `%`, `_`): Prisma `contains` los pasa
// tal cual a ILIKE, y `q=%` devolvería todas las empresas.
export function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function buildWhere(
  query: ListCompanyTargetsQuery,
  technologyCompanyIds?: string[],
  searchTechnologyCompanyIds?: string[],
): Prisma.CompanyTargetWhereInput {
  const insensitive = (value: string) => ({
    equals: value,
    mode: 'insensitive' as const,
  });
  const company: Prisma.CompanyWhereInput = {
    ...(query.industry ? { industry: insensitive(query.industry) } : {}),
    ...(query.country ? { country: insensitive(query.country) } : {}),
    ...(query.city ? { city: insensitive(query.city) } : {}),
    ...(query.metroArea ? { metroArea: insensitive(query.metroArea) } : {}),
    ...(technologyCompanyIds ? { id: { in: technologyCompanyIds } } : {}),
  };
  const contains = (value: string) => ({
    contains: escapeLike(value),
    mode: 'insensitive' as const,
  });
  return {
    ...(query.relationship ? { relationship: query.relationship } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.certainty ? { certainty: query.certainty } : {}),
    ...(query.path ? { path: query.path } : {}),
    ...(query.discoveredBy ? { discoveredBy: query.discoveredBy } : {}),
    company: {
      ...company,
      ...(query.q
        ? {
            OR: [
              { name: contains(query.q) },
              { description: contains(query.q) },
              { domain: contains(query.q) },
              { website: contains(query.q) },
            ],
          }
        : {}),
      // AND para no pisar el OR de `q` si llegan los dos.
      ...(query.search
        ? {
            AND: [
              {
                OR: [
                  { name: contains(query.search) },
                  { description: contains(query.search) },
                  { domain: contains(query.search) },
                  { website: contains(query.search) },
                  { industry: contains(query.search) },
                  { country: contains(query.search) },
                  { city: contains(query.search) },
                  { address: contains(query.search) },
                  // metroArea es texto libre corto (CDMX, ZM…), sin enum en
                  // el código: coincidencia exacta sin mayúsculas. Prisma
                  // traduce `equals` insensible a ILIKE, así que se escapa.
                  { metroArea: insensitive(escapeLike(query.search)) },
                  { id: { in: searchTechnologyCompanyIds ?? [] } },
                ],
              },
            ],
          }
        : {}),
    },
  };
}
