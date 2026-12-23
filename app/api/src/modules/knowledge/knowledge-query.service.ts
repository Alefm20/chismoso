import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';
import type { Viewer } from '../../core/context/identity.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import type { ListNodesQuery, NeighborsQuery } from './knowledge.schemas.js';
import { visibleEdges, visibleNodes, visibleRelations } from './visibility.js';

const NODE_SUMMARY = {
  id: true,
  type: true,
  key: true,
  label: true,
  layer: true,
  status: true,
  origin: true,
  confidence: true,
  refEntityType: true,
  refEntityId: true,
  updatedAt: true,
} as const;

const TIMELINE_DAYS = 30;
const RING = 260; // radio mínimo entre anillos del vecindario
const MIN_GAP = 110; // px mínimos entre nodos vecinos de un anillo

// Lectura del cerebro de una empresa para el Centro del agente (REQ-082). Cada persona
// recibe, también en los recuentos, solo lo que puede ver (visibility.ts).
@Injectable()
export class KnowledgeQueryService {
  constructor(private readonly db: TenantDb) {}

  async overview(viewer: Viewer) {
    const { tenantId, userId, permissions } = viewer;
    const visible = visibleNodes(viewer);
    // Los eventos pueden ser de un plan o de una propuesta: sin verlos todos, solo cuentan los propios.
    const events = permissions.has('ia.aprobar') && permissions.has('cerebro.editar') ? {} : { userId };
    const since = new Date(Date.now() - TIMELINE_DAYS * 86_400_000);
    const { nodes, edges, byStatus, byLayer, byType, recent, created, ledgerPending, ledgerFailed, lastProcessed } =
      await this.db.run(tenantId, async (tx) => ({
        nodes: await tx.knowledgeNode.count({ where: visible }),
        edges: await tx.knowledgeEdge.count({ where: { status: { notIn: ['REJECTED', 'OBSOLETE'] }, ...visibleEdges(viewer, visible) } }),
        byStatus: await tx.knowledgeNode.groupBy({ by: ['status'], where: visible, _count: { _all: true } }),
        byLayer: await tx.knowledgeNode.groupBy({ by: ['layer'], where: visible, _count: { _all: true } }),
        byType: await tx.knowledgeNode.groupBy({ by: ['type', 'status'], where: visible, _count: { _all: true } }),
        recent: await tx.knowledgeNode.findMany({ where: visible, orderBy: { updatedAt: 'desc' }, take: 12, select: NODE_SUMMARY }),
        created: await tx.knowledgeNode.findMany({ where: { createdAt: { gte: since }, ...visible }, select: { createdAt: true, layer: true } }),
        ledgerPending: await tx.knowledgeEvent.count({ where: { processedAt: null, attempts: { lt: 5 }, ...events } }),
        ledgerFailed: await tx.knowledgeEvent.count({ where: { processedAt: null, attempts: { gte: 5 }, ...events } }),
        lastProcessed: await tx.knowledgeEvent.findFirst({
          where: { processedAt: { not: null }, ...events },
          orderBy: { processedAt: 'desc' },
          select: { processedAt: true },
        }),
      }));

    const count = <K extends string>(rows: ({ _count: { _all: number } } & Record<K, string>)[], key: K) =>
      Object.fromEntries(rows.map((r) => [r[key], r._count._all])) as Record<string, number>;

    // Tipos con su desglose por estado, de mayor a menor.
    const types = new Map<string, { type: string; total: number; byStatus: Record<string, number> }>();
    for (const r of byType) {
      const t = types.get(r.type) ?? { type: r.type, total: 0, byStatus: {} };
      t.total += r._count._all;
      t.byStatus[r.status] = r._count._all;
      types.set(r.type, t);
    }

    // Nodos nuevos por día y capa (evolución del cerebro).
    const days: { date: string; SEMANTIC: number; EPISODIC: number; STRATEGIC: number }[] = [];
    for (let i = TIMELINE_DAYS - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      days.push({ date: d, SEMANTIC: 0, EPISODIC: 0, STRATEGIC: 0 });
    }
    const index = new Map(days.map((d, i) => [d.date, i]));
    for (const n of created) {
      const i = index.get(n.createdAt.toISOString().slice(0, 10));
      if (i !== undefined) days[i][n.layer]++;
    }

    return {
      totals: { nodes, edges },
      byStatus: count(byStatus, 'status'),
      byLayer: count(byLayer, 'layer'),
      byType: [...types.values()].sort((a, b) => b.total - a.total),
      recent,
      timeline: days,
      ledger: { pending: ledgerPending, failed: ledgerFailed, lastProcessedAt: lastProcessed?.processedAt ?? null },
    };
  }

  async list(viewer: Viewer, q: ListNodesQuery) {
    const visible = visibleNodes(viewer);
    const where: Prisma.KnowledgeNodeWhereInput = {
      ...visible,
      ...(q.type ? { type: q.type } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.layer ? { layer: q.layer } : {}),
      ...(q.q ? { label: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    return this.db.run(viewer.tenantId, async (tx) => ({
      total: await tx.knowledgeNode.count({ where }),
      items: await tx.knowledgeNode.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: q.offset,
        take: q.limit,
        select: { ...NODE_SUMMARY, _count: { select: { outgoing: { where: { to: visible, ...visibleRelations(viewer) } }, incoming: { where: { from: visible, ...visibleRelations(viewer) } } } } },
      }),
    }));
  }

  /** Ficha: nodo, relaciones, historial (AuditEvent) y eventos fuente. */
  async detail(viewer: Viewer, id: string) {
    const visible = visibleNodes(viewer);
    return this.db.run(viewer.tenantId, async (tx) => {
      const node = await tx.knowledgeNode.findFirst({
        where: { id, ...visible },
        include: {
          outgoing: { where: { to: visible, ...visibleRelations(viewer) }, include: { to: { select: NODE_SUMMARY } }, orderBy: { updatedAt: 'desc' }, take: 100 },
          incoming: { where: { from: visible, ...visibleRelations(viewer) }, include: { from: { select: NODE_SUMMARY } }, orderBy: { updatedAt: 'desc' }, take: 100 },
        },
      });
      if (!node) throw new NotFoundException('nodo no encontrado');
      const history = await tx.auditEvent.findMany({
        where: { entityType: 'KnowledgeNode', entityId: id },
        orderBy: { occurredAt: 'desc' },
        take: 50,
      });
      const sourceEvents = node.refEntityId
        ? await tx.knowledgeEvent.findMany({
            where: { payload: { path: ['entityId'], equals: node.refEntityId } },
            orderBy: { occurredAt: 'desc' },
            take: 20,
            select: { id: true, type: true, occurredAt: true, processedAt: true, error: true, payload: true },
          })
        : [];
      return { ...node, history, sourceEvents };
    });
  }

  /**
   * Vecindario de 1–2 saltos con layout radial calculado aquí, para que la
   * web solo dibuje. Recorrido en anchura (2 consultas como mucho).
   */
  async neighbors(viewer: Viewer, id: string, q: NeighborsQuery) {
    const { tenantId } = viewer;
    const visible = visibleNodes(viewer);
    const center = await this.db.run(tenantId, (tx) => tx.knowledgeNode.findFirst({ where: { id, ...visible }, select: NODE_SUMMARY }));
    if (!center) throw new NotFoundException('nodo no encontrado');
    const hidden: KnowledgeStatus[] = q.includeRejected ? [] : ['REJECTED'];

    const depthOf = new Map<string, number>([[id, 0]]);
    const parentOf = new Map<string, string>();
    const edges = new Map<string, { id: string; fromId: string; toId: string; relation: string; status: KnowledgeStatus }>();
    let frontier = [id];

    for (let depth = 1; depth <= q.depth && frontier.length; depth++) {
      const found = await this.db.run(tenantId, (tx) =>
        tx.knowledgeEdge.findMany({
          where: {
            OR: [{ fromId: { in: frontier } }, { toId: { in: frontier } }],
            status: { notIn: hidden },
            ...visibleRelations(viewer),
            from: { status: { notIn: hidden }, ...visible },
            to: { status: { notIn: hidden }, ...visible },
          },
          orderBy: { updatedAt: 'desc' },
          take: q.limit * 3,
          select: { id: true, fromId: true, toId: true, relation: true, status: true },
        }),
      );
      const next: string[] = [];
      for (const e of found) {
        const [known, other] = frontier.includes(e.fromId) ? [e.fromId, e.toId] : [e.toId, e.fromId];
        if (!depthOf.has(other)) {
          if (depthOf.size >= q.limit) continue;
          depthOf.set(other, depth);
          parentOf.set(other, known);
          next.push(other);
        }
        edges.set(e.id, e);
      }
      frontier = next;
    }

    const others = await this.db.run(tenantId, (tx) =>
      tx.knowledgeNode.findMany({
        where: { id: { in: [...depthOf.keys()].filter((x) => x !== id) } },
        select: NODE_SUMMARY,
      }),
    );
    const byId = new Map([[id, center], ...others.map((n) => [n.id, n] as const)]);

    // Layout radial: anillo por profundidad; el 2.º anillo, cerca del ángulo de su padre.
    const angle = new Map<string, number>([[id, 0]]);
    const ring1 = [...depthOf].filter(([, d]) => d === 1).map(([n]) => n);
    ring1.forEach((n, i) => angle.set(n, (2 * Math.PI * i) / Math.max(ring1.length, 1)));
    const children = new Map<string, string[]>();
    for (const [n, d] of depthOf) if (d === 2) children.set(parentOf.get(n)!, [...(children.get(parentOf.get(n)!) ?? []), n]);
    const slice = (2 * Math.PI) / Math.max(ring1.length, 1);
    for (const [parent, kids] of children) {
      const base = angle.get(parent) ?? 0;
      kids.forEach((k, i) => angle.set(k, base + slice * ((i + 1) / (kids.length + 1) - 0.5)));
    }

    // Radio de cada anillo según cuántos nodos tiene, para que no se solapen.
    const ringSize = (d: number) => [...depthOf.values()].filter((x) => x === d).length;
    const fit = (n: number) => Math.max(RING, (n * MIN_GAP) / (2 * Math.PI));
    const r1 = fit(ringSize(1));
    const radius = [0, r1, r1 + fit(ringSize(2))];

    const nodes = [...depthOf]
      .filter(([n]) => byId.has(n))
      .map(([n, depth]) => {
        const a = angle.get(n) ?? 0;
        return { ...byId.get(n)!, depth, x: Math.round(Math.cos(a) * radius[depth]), y: Math.round(Math.sin(a) * radius[depth]) };
      });
    const shown = new Set(nodes.map((n) => n.id));
    return {
      center: id,
      nodes,
      edges: [...edges.values()].filter((e) => shown.has(e.fromId) && shown.has(e.toId)),
      truncated: depthOf.size >= q.limit,
    };
  }

  /** graph.json: exportación del cerebro (DEC-064), no la fuente de verdad. */
  async export(viewer: Viewer) {
    const visible = visibleNodes(viewer);
    const { nodes, edges } = await this.db.run(viewer.tenantId, async (tx) => ({
      nodes: await tx.knowledgeNode.findMany({ where: visible, orderBy: { createdAt: 'asc' } }),
      edges: await tx.knowledgeEdge.findMany({ where: visibleEdges(viewer, visible), orderBy: { createdAt: 'asc' } }),
    }));
    return { format: 'chismoso-brain/v1', exportedAt: new Date().toISOString(), nodes, edges };
  }

  /** Cuántos nodos y relaciones ve esta persona, en cualquier estado. */
  async counts(viewer: Viewer) {
    const visible = visibleNodes(viewer);
    return this.db.run(viewer.tenantId, async (tx) => ({
      nodes: await tx.knowledgeNode.count({ where: visible }),
      edges: await tx.knowledgeEdge.count({ where: visibleEdges(viewer, visible) }),
    }));
  }
}
