import { Injectable, Logger } from '@nestjs/common';
import type { KnowledgeOrigin, KnowledgeStatus, ProfessionalFactKind } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { PERSON_KEY, normalizeKey, type NodeType, type Relation } from './knowledge.catalog.js';
import { KnowledgeService, type KnowledgeActor } from './knowledge.service.js';

const SYSTEM: KnowledgeActor = { kind: 'SYSTEM' };

// Hecho del CV → tipo de nodo y relación desde la persona.
const FACT_MAP: Record<ProfessionalFactKind, [NodeType, Relation]> = {
  EXPERIENCE: ['Experience', 'HAS_EXPERIENCE'],
  SKILL: ['Skill', 'HAS_SKILL'],
  TECHNOLOGY: ['Technology', 'USES_TECHNOLOGY'],
  PROJECT: ['Project', 'BUILT'],
  ACHIEVEMENT: ['Achievement', 'ACHIEVED'],
  EDUCATION: ['Education', 'HAS_EDUCATION'],
  LANGUAGE: ['Language', 'SPEAKS'],
  LINK: ['Link', 'HAS_LINK'],
};

// Límites de la proyección completa (volumen bajo, ASM-001; el grafo
// conserva lo reciente y lo que tiene actividad).
const MAX_RUNS = 300;
const MAX_OPPORTUNITIES = 500;

const PLAN_REF_TYPES = ['CompanyTarget', 'Company', 'JobOpportunity', 'Application', 'SearchDefinition'] as const;
type PlanRefType = (typeof PLAN_REF_TYPES)[number];
const MAX_PLAN_REFS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProjectionResult {
  nodes: number;
  edges: number;
  obsoleted: number;
}

/**
 * Proyecta al cerebro lo que FindWork ya sabe (DEC-064). Idempotente: se
 * puede repetir y no duplica. Cada método por entidad lo reutiliza el
 * extractor de eventos (S3).
 */
@Injectable()
export class KnowledgeProjector {
  private readonly logger = new Logger(KnowledgeProjector.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledge: KnowledgeService,
  ) {}

  async person() {
    return this.knowledge.upsertNode(
      { type: 'Person', key: PERSON_KEY, label: 'Yo', status: 'CONFIRMED', origin: 'SYSTEM' },
      SYSTEM,
    );
  }

  private async link(fromId: string, toId: string, relation: Relation, status: KnowledgeStatus, origin: KnowledgeOrigin) {
    return this.knowledge.upsertEdge({ fromId, toId, relation, status, origin }, SYSTEM);
  }

  async projectFact(id: string) {
    const fact = await this.prisma.professionalFact.findUnique({ where: { id } });
    if (!fact) return this.knowledge.obsoleteByRef('ProfessionalFact', id);
    const me = await this.person();
    const [type, relation] = FACT_MAP[fact.kind];
    const status: KnowledgeStatus =
      fact.status === 'CONFIRMED' || fact.status === 'CORRECTED'
        ? 'CONFIRMED'
        : fact.status === 'REJECTED'
          ? 'REJECTED'
          : fact.origin === 'INFERRED_AGENT'
            ? 'INFERRED'
            : 'PENDING';
    const origin: KnowledgeOrigin =
      fact.origin === 'CORRECTED_USER' ? 'USER' : fact.origin === 'INFERRED_AGENT' ? 'AGENT' : 'DOCUMENT';
    const node = await this.knowledge.upsertNode(
      {
        type,
        key: `fact:${fact.id}`,
        label: fact.content.slice(0, 300),
        value: { content: fact.content, sourceQuote: fact.sourceQuote, documentId: fact.documentId },
        status,
        origin,
        refEntityType: 'ProfessionalFact',
        refEntityId: fact.id,
      },
      SYSTEM,
    );
    await this.link(me.id, node.id, relation, status, origin);
    return 1;
  }

  async projectSkills() {
    const me = await this.person();
    const skills = await this.prisma.candidateSkill.findMany({ include: { technology: true } });
    for (const s of skills) {
      const tech = await this.knowledge.upsertNode(
        {
          type: 'Technology',
          key: normalizeKey(s.technology.name),
          label: s.technology.name,
          value: { category: s.technology.category },
          status: 'CONFIRMED',
          origin: 'USER',
          refEntityType: 'Technology',
          refEntityId: s.technology.id,
        },
        SYSTEM,
      );
      await this.link(me.id, tech.id, 'USES_TECHNOLOGY', 'CONFIRMED', 'USER');
    }
    // Tecnologías que dejaron de estar en el perfil: la relación queda obsoleta.
    const current = new Set(skills.map((s) => normalizeKey(s.technology.name)));
    const edges = await this.prisma.knowledgeEdge.findMany({
      where: { fromId: me.id, relation: 'USES_TECHNOLOGY', status: 'CONFIRMED', origin: 'USER' },
      include: { to: true },
    });
    for (const e of edges) {
      if (!current.has(e.to.key)) {
        await this.prisma.knowledgeEdge.update({ where: { id: e.id }, data: { status: 'OBSOLETE' } });
      }
    }
    return skills.length;
  }

  async projectPreferences() {
    const pref = await this.prisma.jobPreference.findFirst();
    if (!pref) return 0;
    const me = await this.person();
    const data = (pref.data ?? {}) as Record<string, unknown>;
    const confirmed = new Set(pref.confirmedFields);
    const st = (field: string): KnowledgeStatus => (confirmed.has(field) ? 'CONFIRMED' : 'INFERRED');
    const or = (field: string): KnowledgeOrigin => (confirmed.has(field) ? 'USER' : 'DOCUMENT');
    let n = 0;

    const add = async (field: string, type: NodeType, relation: Relation, key: string, label: string, value: unknown) => {
      const node = await this.knowledge.upsertNode(
        {
          type,
          key,
          label,
          value: { field, value } as never,
          status: st(field),
          origin: or(field),
          refEntityType: 'JobPreference',
          refEntityId: pref.id,
        },
        SYSTEM,
      );
      await this.link(me.id, node.id, relation, st(field), or(field));
      n++;
    };

    for (const p of (data.positions as string[] | undefined) ?? []) {
      await add('positions', 'Goal', 'PURSUES', `role:${normalizeKey(p)}`, p, p);
    }
    for (const t of (data.technologies as string[] | undefined) ?? []) {
      const tech = await this.knowledge.ensureNode(
        { type: 'Technology', key: normalizeKey(t), label: t, status: st('technologies'), origin: or('technologies') },
        SYSTEM,
      );
      await this.link(me.id, tech.id, 'PREFERS', st('technologies'), or('technologies'));
      n++;
    }
    for (const l of (data.locations as string[] | undefined) ?? []) {
      await add('locations', 'Preference', 'PREFERS', `location:${normalizeKey(l)}`, `Ubicación: ${l}`, l);
    }
    const scalar: [string, string][] = [
      ['modality', 'Modalidad'],
      ['seniority', 'Seniority'],
      ['contractType', 'Contrato'],
      ['salaryMin', 'Salario mínimo'],
      ['salaryMax', 'Salario máximo'],
    ];
    // phone/email no entran al cerebro: son datos de contacto, no conocimiento.
    for (const [field, label] of scalar) {
      if (data[field] === undefined || data[field] === null || data[field] === '') continue;
      await add(field, 'Preference', 'PREFERS', `pref:${field}`, `${label}: ${typeof data[field] === "object" ? JSON.stringify(data[field]) : String(data[field] as string | number)}`, data[field]);
    }
    return n;
  }

  private async techNode(name: string) {
    return this.knowledge.ensureNode(
      { type: 'Technology', key: normalizeKey(name), label: name, status: 'INFERRED', origin: 'ACTIVITY' },
      SYSTEM,
    );
  }

  private async companyNode(companyId: string) {
    const c = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!c) return null;
    return this.knowledge.upsertNode(
      {
        type: 'Company',
        key: `company:${c.id}`,
        label: c.name,
        value: { website: c.website, industry: c.industry, city: c.city, country: c.country, size: c.size },
        status: 'CONFIRMED',
        origin: 'ACTIVITY',
        refEntityType: 'Company',
        refEntityId: c.id,
      },
      SYSTEM,
    );
  }

  /** Una empresa cambió: solo se refresca si ya está en el cerebro. */
  async refreshCompany(companyId: string) {
    const node = await this.prisma.knowledgeNode.findUnique({
      where: { type_key: { type: 'Company', key: `company:${companyId}` } },
    });
    if (!node) return 0;
    const c = await this.companyNode(companyId);
    return c ? 1 : this.knowledge.obsoleteByRef('Company', companyId);
  }

  async projectSearch(id: string) {
    const s = await this.prisma.searchDefinition.findUnique({ where: { id } });
    if (!s) return this.knowledge.obsoleteByRef('SearchDefinition', id);
    const me = await this.person();
    const node = await this.knowledge.upsertNode(
      {
        type: 'Search',
        key: `search:${s.id}`,
        label: s.name,
        value: { path: s.path, terms: s.terms, zones: s.zones, technologies: s.technologies, purpose: s.purpose, active: s.active },
        status: 'CONFIRMED',
        origin: 'ACTIVITY',
        refEntityType: 'SearchDefinition',
        refEntityId: s.id,
      },
      SYSTEM,
    );
    await this.link(me.id, node.id, 'SEARCHED', 'CONFIRMED', 'ACTIVITY');
    for (const t of s.technologies) {
      const tech = await this.techNode(t);
      await this.link(node.id, tech.id, 'USES_TECHNOLOGY', 'CONFIRMED', 'ACTIVITY');
    }
    return 1;
  }

  /** Solo ejecuciones terminadas: una RUNNING no es todavía un hecho. */
  async projectRun(id: string) {
    const r = await this.prisma.discoveryRun.findUnique({ where: { id }, include: { source: true } });
    if (!r) return this.knowledge.obsoleteByRef('DiscoveryRun', id);
    if (r.status === 'RUNNING') return 0;
    await this.projectSearch(r.searchDefinitionId);
    const search = await this.prisma.knowledgeNode.findUnique({
      where: { type_key: { type: 'Search', key: `search:${r.searchDefinitionId}` } },
    });
    const outcome = r.status === 'COMPLETED' ? `${r.newCount} nuevas` : r.status === 'FAILED' ? 'falló' : 'sin conector';
    const node = await this.knowledge.upsertNode(
      {
        type: 'SearchRun',
        key: `run:${r.id}`,
        label: `${r.source.name} · ${outcome}`,
        value: {
          status: r.status,
          trigger: r.trigger,
          startedAt: r.startedAt.toISOString(),
          finishedAt: r.finishedAt?.toISOString() ?? null,
          newCount: r.newCount,
          updatedCount: r.updatedCount,
          duplicateCount: r.duplicateCount,
          errorCount: r.errorCount,
        },
        status: 'CONFIRMED',
        origin: 'ACTIVITY',
        refEntityType: 'DiscoveryRun',
        refEntityId: r.id,
      },
      SYSTEM,
    );
    const source = await this.knowledge.upsertNode(
      {
        type: 'Source',
        key: `source:${r.source.id}`,
        label: r.source.name,
        value: { path: r.source.path, access: r.source.access },
        status: 'CONFIRMED',
        origin: 'SYSTEM',
        refEntityType: 'JobSource',
        refEntityId: r.source.id,
      },
      SYSTEM,
    );
    if (search) await this.link(search.id, node.id, 'RAN', 'CONFIRMED', 'ACTIVITY');
    await this.link(node.id, source.id, 'USED_SOURCE', 'CONFIRMED', 'ACTIVITY');
    return 1;
  }

  async projectCompanyTarget(id: string) {
    const t = await this.prisma.companyTarget.findUnique({ where: { id } });
    if (!t) return this.knowledge.obsoleteByRef('CompanyTarget', id);
    const company = await this.companyNode(t.companyId);
    if (!company) return 0;
    const me = await this.person();
    // El seguimiento de la empresa queda en la relación; un descarte de la
    // persona se refleja como relación rechazada, no como nodo borrado.
    const status: KnowledgeStatus = t.status === 'DISCARDED' ? 'REJECTED' : 'CONFIRMED';
    await this.link(me.id, company.id, 'TARGETS', status, 'ACTIVITY');
    if (t.searchDefinitionId) {
      await this.projectSearch(t.searchDefinitionId);
      const search = await this.prisma.knowledgeNode.findUnique({
        where: { type_key: { type: 'Search', key: `search:${t.searchDefinitionId}` } },
      });
      if (search) await this.link(search.id, company.id, 'FOUND', 'CONFIRMED', 'ACTIVITY');
    }
    return 1;
  }

  async projectOpportunity(id: string) {
    const o = await this.prisma.jobOpportunity.findUnique({ where: { id } });
    if (!o || o.duplicateOfId) return o ? 0 : this.knowledge.obsoleteByRef('JobOpportunity', id);
    const node = await this.knowledge.upsertNode(
      {
        type: 'Opportunity',
        key: `opportunity:${o.id}`,
        label: o.title,
        value: {
          modality: o.modality,
          location: o.location,
          lifecycle: o.lifecycle,
          certainty: o.certainty,
          url: o.originalUrl,
          technologies: o.technologies,
        },
        status: o.lifecycle === 'OUTDATED' || o.lifecycle === 'DUPLICATE' ? 'OBSOLETE' : 'CONFIRMED',
        origin: 'ACTIVITY',
        refEntityType: 'JobOpportunity',
        refEntityId: o.id,
      },
      SYSTEM,
    );
    const company = await this.companyNode(o.companyId);
    if (company) await this.link(node.id, company.id, 'AT_COMPANY', 'CONFIRMED', 'ACTIVITY');
    for (const t of o.technologies.slice(0, 15)) {
      const tech = await this.techNode(t);
      await this.link(node.id, tech.id, 'USES_TECHNOLOGY', 'CONFIRMED', 'ACTIVITY');
    }
    return 1;
  }

  async projectApplication(id: string) {
    const a = await this.prisma.application.findUnique({
      where: { id },
      include: { companyTarget: true, jobOpportunity: true },
    });
    if (!a) return this.knowledge.obsoleteByRef('Application', id);
    const me = await this.person();
    const companyId = a.jobOpportunity?.companyId ?? a.companyTarget?.companyId;
    const company = companyId ? await this.prisma.company.findUnique({ where: { id: companyId } }) : null;
    const node = await this.knowledge.upsertNode(
      {
        type: 'Application',
        key: `application:${a.id}`,
        label: `${a.jobOpportunity?.title ?? 'Candidatura espontánea'}${company ? ` · ${company.name}` : ''}`,
        value: { stage: a.stage, targetType: a.targetType, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() },
        status: 'CONFIRMED',
        origin: 'ACTIVITY',
        refEntityType: 'Application',
        refEntityId: a.id,
      },
      SYSTEM,
    );
    await this.link(me.id, node.id, 'PURSUES', 'CONFIRMED', 'ACTIVITY');
    if (a.jobOpportunityId) {
      await this.projectOpportunity(a.jobOpportunityId);
      const opp = await this.prisma.knowledgeNode.findUnique({
        where: { type_key: { type: 'Opportunity', key: `opportunity:${a.jobOpportunityId}` } },
      });
      if (opp) await this.link(node.id, opp.id, 'APPLIED_TO', 'CONFIRMED', 'ACTIVITY');
    }
    if (companyId) {
      const c = await this.companyNode(companyId);
      if (c) await this.link(node.id, c.id, 'AT_COMPANY', 'CONFIRMED', 'ACTIVITY');
    }
    return 1;
  }

  /**
   * Un plan de subagentes es un episodio (plan) y, si terminó con resumen, un
   * aprendizaje inferido (PlanOutcome). Las aristas 'PRODUCED' solo apuntan a
   * nodos que ya existen: no se inventan.
   */
  async projectPlan(id: string) {
    const plan = await this.prisma.agentPlan.findUnique({ where: { id }, include: { steps: { orderBy: { order: 'asc' } } } });
    if (!plan) return this.knowledge.obsoleteByRef('AgentPlan', id);
    const dead = plan.status === 'REJECTED' || plan.status === 'EXPIRED' || plan.status === 'CANCELLED';
    const node = await this.knowledge.upsertNode(
      {
        type: 'Plan',
        key: plan.id,
        label: plan.title,
        value: {
          skill: plan.skill,
          scope: plan.scope,
          origin: plan.origin,
          status: plan.status,
          contemplates: plan.contemplates,
          approvedAt: plan.approvedAt?.toISOString() ?? null,
          finishedAt: plan.finishedAt?.toISOString() ?? null,
          claudeCalls: plan.claudeCalls,
          steps: plan.steps.map((s) => ({ order: s.order, subagentType: s.subagentType, status: s.status })),
        },
        status: dead ? 'OBSOLETE' : 'CONFIRMED',
        origin: 'ACTIVITY',
        refEntityType: 'AgentPlan',
        refEntityId: plan.id,
      },
      SYSTEM,
    );
    if (dead) await this.knowledge.obsoleteByRef('AgentPlan', plan.id);
    if (dead || plan.status !== 'DONE' || !plan.summary) {
      // Sin resultado vigente: el aprendizaje y lo que el plan produjo quedan obsoletos.
      if (!dead) {
        await this.prisma.knowledgeNode.updateMany({
          where: { type: 'PlanOutcome', key: plan.id, status: { not: 'OBSOLETE' } },
          data: { status: 'OBSOLETE', validTo: new Date() },
        });
      }
      await this.prisma.knowledgeEdge.updateMany({
        where: { fromId: node.id, relation: 'PRODUCED', status: { not: 'OBSOLETE' } },
        data: { status: 'OBSOLETE' },
      });
      return 1;
    }

    // Los refs de los informes son datos no confiables: lista blanca de tipos,
    // solo uuid, tope por tipo y dedupe.
    const refs = new Map<PlanRefType, Set<string>>();
    for (const step of plan.steps) {
      const report = step.report;
      if (!report || typeof report !== 'object' || Array.isArray(report)) continue;
      const r = (report as { refs?: unknown }).refs;
      if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
      for (const entityType of PLAN_REF_TYPES) {
        if (!Object.prototype.hasOwnProperty.call(r, entityType)) continue;
        const ids = (r as Record<string, unknown>)[entityType];
        if (!Array.isArray(ids)) continue;
        const set = refs.get(entityType) ?? new Set<string>();
        for (const x of ids) {
          if (set.size >= MAX_PLAN_REFS) break;
          if (typeof x === 'string' && UUID.test(x)) set.add(x);
        }
        refs.set(entityType, set);
      }
    }
    const results = new Map<string, number>();
    for (const [entityType, ids] of refs) results.set(entityType, ids.size);
    await this.knowledge.upsertNode(
      {
        type: 'PlanOutcome',
        key: plan.id,
        label: `Resultado: ${plan.title}`,
        value: { skill: plan.skill, summary: plan.summary.slice(0, 2000), results: Object.fromEntries(results) },
        status: 'INFERRED',
        origin: 'AGENT',
        refEntityType: 'AgentPlan',
        refEntityId: plan.id,
      },
      SYSTEM,
    );

    // Claves de nodo por tipo; un findMany por tipo.
    const keys = new Map<NodeType, Set<string>>();
    const want = (type: NodeType, key: string) => keys.set(type, (keys.get(type) ?? new Set<string>()).add(key));
    const companyTargetIds = [...(refs.get('CompanyTarget') ?? [])];
    if (companyTargetIds.length) {
      const rows = await this.prisma.companyTarget.findMany({ where: { id: { in: companyTargetIds } }, select: { companyId: true } });
      for (const t of rows) want('Company', `company:${t.companyId}`);
    }
    for (const x of refs.get('Company') ?? []) want('Company', `company:${x}`);
    for (const x of refs.get('JobOpportunity') ?? []) want('Opportunity', `opportunity:${x}`);
    for (const x of refs.get('Application') ?? []) want('Application', `application:${x}`);
    for (const x of refs.get('SearchDefinition') ?? []) want('Search', `search:${x}`);
    for (const [type, set] of keys) {
      const nodes = await this.prisma.knowledgeNode.findMany({ where: { type, key: { in: [...set] } }, select: { id: true } });
      for (const to of nodes) await this.link(node.id, to.id, 'PRODUCED', 'INFERRED', 'AGENT');
    }
    return 1;
  }

  /** Proyección completa (backfill). Repetible. */
  async projectAll(): Promise<ProjectionResult> {
    const before = await this.counts();
    await this.person();
    const facts = await this.prisma.professionalFact.findMany({ select: { id: true } });
    for (const f of facts) await this.projectFact(f.id);
    await this.projectSkills();
    await this.projectPreferences();
    for (const s of await this.prisma.searchDefinition.findMany({ select: { id: true } })) await this.projectSearch(s.id);
    const runs = await this.prisma.discoveryRun.findMany({
      where: { status: { not: 'RUNNING' } },
      orderBy: { startedAt: 'desc' },
      take: MAX_RUNS,
      select: { id: true },
    });
    for (const r of runs) await this.projectRun(r.id);
    for (const t of await this.prisma.companyTarget.findMany({ select: { id: true } })) await this.projectCompanyTarget(t.id);
    const opps = await this.prisma.jobOpportunity.findMany({
      where: { duplicateOfId: null },
      orderBy: { detectedAt: 'desc' },
      take: MAX_OPPORTUNITIES,
      select: { id: true },
    });
    for (const o of opps) await this.projectOpportunity(o.id);
    for (const a of await this.prisma.application.findMany({ select: { id: true } })) await this.projectApplication(a.id);
    for (const p of await this.prisma.agentPlan.findMany({ select: { id: true } })) await this.projectPlan(p.id);
    const obsoleted = await this.reconcile();
    const after = await this.counts();
    const result = { nodes: after.nodes - before.nodes, edges: after.edges - before.edges, obsoleted };
    this.logger.log(`proyección del cerebro: ${JSON.stringify(result)}`);
    return result;
  }

  private async counts() {
    const [nodes, edges] = await Promise.all([this.prisma.knowledgeNode.count(), this.prisma.knowledgeEdge.count()]);
    return { nodes, edges };
  }

  // Nodos cuya entidad fuente ya no existe → OBSOLETE.
  private async reconcile() {
    const checks: [string, (ids: string[]) => Promise<{ id: string }[]>][] = [
      ['ProfessionalFact', (ids) => this.prisma.professionalFact.findMany({ where: { id: { in: ids } }, select: { id: true } })],
      ['SearchDefinition', (ids) => this.prisma.searchDefinition.findMany({ where: { id: { in: ids } }, select: { id: true } })],
      ['Company', (ids) => this.prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true } })],
      ['JobOpportunity', (ids) => this.prisma.jobOpportunity.findMany({ where: { id: { in: ids } }, select: { id: true } })],
      ['Application', (ids) => this.prisma.application.findMany({ where: { id: { in: ids } }, select: { id: true } })],
      ['AgentPlan', (ids) => this.prisma.agentPlan.findMany({ where: { id: { in: ids } }, select: { id: true } })],
      ['DiscoveryRun', (ids) => this.prisma.discoveryRun.findMany({ where: { id: { in: ids } }, select: { id: true } })],
    ];
    let n = 0;
    for (const [refEntityType, find] of checks) {
      const nodes = await this.prisma.knowledgeNode.findMany({
        where: { refEntityType, status: { notIn: ['OBSOLETE', 'REJECTED'] } },
        select: { refEntityId: true },
      });
      const ids = nodes.map((x) => x.refEntityId).filter((x): x is string => !!x);
      if (!ids.length) continue;
      const alive = new Set((await find(ids)).map((x) => x.id));
      for (const id of ids) if (!alive.has(id)) n += await this.knowledge.obsoleteByRef(refEntityType, id);
    }
    return n;
  }
}
