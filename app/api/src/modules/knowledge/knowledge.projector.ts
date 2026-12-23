import { Injectable, Logger } from '@nestjs/common';
import type { KnowledgeOrigin, KnowledgeStatus } from '../../generated/prisma/enums.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { PERSON_KEY, type Relation } from './knowledge.catalog.js';
import { MarketProjector } from './market.projector.js';
import { KnowledgeService, type KnowledgeActor } from './knowledge.service.js';

// Lo que un paso de un plan puede declarar como producido: nodos del cerebro.
const PLAN_REF_TYPES = ['KnowledgeNode'] as const;
type PlanRefType = (typeof PLAN_REF_TYPES)[number];
const MAX_PLAN_REFS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProjectionResult {
  nodes: number;
  edges: number;
  obsoleted: number;
}

/**
 * Proyecta al cerebro lo que Chismoso ya sabe (DEC-064): la empresa, sus planes, el
 * mercado, las conversaciones y las decisiones. Idempotente: se puede repetir y no duplica. Lo reutiliza el
 * extractor de eventos.
 */
@Injectable()
export class KnowledgeProjector {
  private readonly logger = new Logger(KnowledgeProjector.name);

  constructor(
    private readonly db: TenantDb,
    private readonly knowledge: KnowledgeService,
    private readonly market: MarketProjector,
  ) {}

  /** El nodo raíz de la empresa. */
  async person(tenantId: string) {
    return this.knowledge.upsertNode(
      { type: 'Person', key: PERSON_KEY, label: 'Yo', status: 'CONFIRMED', origin: 'SYSTEM' },
      { kind: 'SYSTEM', tenantId, userId: null },
    );
  }

  private async link(actor: KnowledgeActor, fromId: string, toId: string, relation: Relation, status: KnowledgeStatus, origin: KnowledgeOrigin) {
    return this.knowledge.upsertEdge({ fromId, toId, relation, status, origin }, actor);
  }

  /**
   * Un plan de subagentes es un episodio (plan) y, si terminó con resumen, un
   * aprendizaje inferido (PlanOutcome). Las aristas 'PRODUCED' solo apuntan a
   * nodos que ya existen: no se inventan.
   */
  async projectPlan(tenantId: string, id: string) {
    const plan = await this.db.run(tenantId, (tx) =>
      tx.agentPlan.findUnique({ where: { id }, include: { steps: { orderBy: { order: 'asc' } } } }),
    );
    if (!plan) return this.knowledge.obsoleteByRef(tenantId, 'AgentPlan', id);
    // La persona sale del propio plan.
    const actor: KnowledgeActor = { kind: 'SYSTEM', tenantId, userId: plan.userId };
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
      actor,
    );
    if (dead) await this.knowledge.obsoleteByRef(tenantId, 'AgentPlan', plan.id);
    if (dead || plan.status !== 'DONE' || !plan.summary) {
      // Sin resultado vigente: el aprendizaje y lo que el plan produjo quedan obsoletos.
      await this.db.run(tenantId, async (tx) => {
        if (!dead) {
          await tx.knowledgeNode.updateMany({
            where: { type: 'PlanOutcome', key: plan.id, status: { not: 'OBSOLETE' } },
            data: { status: 'OBSOLETE', validTo: new Date() },
          });
        }
        await tx.knowledgeEdge.updateMany({
          where: { fromId: node.id, relation: 'PRODUCED', status: { not: 'OBSOLETE' } },
          data: { status: 'OBSOLETE' },
        });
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
      actor,
    );

    const produced = [...(refs.get('KnowledgeNode') ?? [])];
    if (produced.length) {
      const nodes = await this.db.run(tenantId, (tx) => tx.knowledgeNode.findMany({ where: { id: { in: produced } }, select: { id: true } }));
      for (const to of nodes) if (to.id !== node.id) await this.link(actor, node.id, to.id, 'PRODUCED', 'INFERRED', 'AGENT');
    }
    return 1;
  }

  /** Proyección completa de una empresa (backfill). Repetible. */
  async projectAll(tenantId: string): Promise<ProjectionResult> {
    const before = await this.counts(tenantId);
    await this.person(tenantId);
    const plans = await this.db.run(tenantId, (tx) => tx.agentPlan.findMany({ select: { id: true } }));
    for (const p of plans) await this.projectPlan(tenantId, p.id);
    const market = await this.market.syncMarket(tenantId);
    const activity = await this.market.syncActivity(tenantId);
    const obsoleted = (await this.reconcile(tenantId)) + market.obsoleted + activity.obsoleted;
    const after = await this.counts(tenantId);
    const result = { nodes: after.nodes - before.nodes, edges: after.edges - before.edges, obsoleted };
    this.logger.log(`proyección del cerebro: ${JSON.stringify(result)}`);
    return result;
  }

  private async counts(tenantId: string) {
    return this.db.run(tenantId, async (tx) => ({ nodes: await tx.knowledgeNode.count(), edges: await tx.knowledgeEdge.count() }));
  }

  // Nodos cuya entidad fuente ya no existe → OBSOLETE.
  private async reconcile(tenantId: string) {
    const checks: [string, (ids: string[]) => Promise<{ id: string }[]>][] = [
      ['AgentPlan', (ids) => this.db.run(tenantId, (tx) => tx.agentPlan.findMany({ where: { id: { in: ids } }, select: { id: true } }))],
    ];
    let n = 0;
    for (const [refEntityType, find] of checks) {
      const nodes = await this.db.run(tenantId, (tx) =>
        tx.knowledgeNode.findMany({
          where: { refEntityType, status: { notIn: ['OBSOLETE', 'REJECTED'] } },
          select: { refEntityId: true },
        }),
      );
      const ids = nodes.map((x) => x.refEntityId).filter((x): x is string => !!x);
      if (!ids.length) continue;
      const alive = new Set((await find(ids)).map((x) => x.id));
      for (const id of ids) if (!alive.has(id)) n += await this.knowledge.obsoleteByRef(tenantId, refEntityType, id);
    }
    return n;
  }
}
