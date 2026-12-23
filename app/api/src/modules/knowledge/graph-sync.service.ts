import { Injectable } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { LAYER_BY_TYPE, type NodeType, type Relation } from './knowledge.catalog.js';
import { idOf, type Graph } from './market-graph.js';

const BATCH = 500;
const UPDATE_BATCH = 100;

function* chunks<T>(list: T[], size: number) {
  for (let i = 0; i < list.length; i += size) yield list.slice(i, i + size);
}

export interface SyncResult {
  created: number;
  updated: number;
  obsoleted: number;
}

/**
 * Deja en el cerebro de una empresa los nodos y relaciones de un grafo calculado: crea lo
 * que falta, cambia solo lo distinto y marca obsoleto lo que ya no está (nunca borra).
 * Repetirlo no escribe nada. Lo que curó una persona conserva su texto y su estado.
 */
@Injectable()
export class GraphSync {
  constructor(private readonly db: TenantDb) {}

  /** `owned`: tipos y relaciones de los que `graph` es la lista completa. */
  async apply(tenantId: string, graph: Graph, owned: { types: readonly NodeType[]; relations: readonly Relation[] }): Promise<SyncResult> {
    const now = new Date();
    const existing = await this.db.run(tenantId, (tx) => tx.knowledgeNode.findMany({ where: { tenantId, type: { in: [...owned.types] } } }));
    const byKey = new Map(existing.map((n) => [idOf(n.type as NodeType, n.key), n]));

    const missing = [...graph.nodes].filter(([id]) => !byKey.has(id)).map(([, n]) => n);
    let created = 0;
    for (const part of chunks(missing, BATCH)) {
      const data = part.map((n) => ({ ...n, label: n.label.slice(0, 300), layer: LAYER_BY_TYPE[n.type], tenantId }));
      created += (await this.db.run(tenantId, (tx) => tx.knowledgeNode.createMany({ data, skipDuplicates: true }))).count;
    }

    const changes: { id: string; data: Record<string, unknown> }[] = [];
    let obsoleted = 0;
    for (const [id, node] of byKey) {
      const want = graph.nodes.get(id);
      if (!want) {
        if (node.status === 'OBSOLETE' || node.status === 'REJECTED') continue;
        changes.push({ id: node.id, data: { status: 'OBSOLETE', validTo: now } });
        obsoleted++;
        continue;
      }
      if (node.curatedAt) {
        // Obsoleto por la desaparición de su fuente, no por la persona (que fija las dos fechas a la vez): vuelve.
        const bySystem = node.status === 'OBSOLETE' && node.validTo !== null && node.validTo.getTime() - node.curatedAt.getTime() > 1000;
        if (bySystem) changes.push({ id: node.id, data: { status: 'CONFIRMED', validTo: null } });
        continue;
      }
      const data = { label: want.label.slice(0, 300), value: want.value, status: want.status, origin: want.origin, refEntityType: want.refEntityType, refEntityId: want.refEntityId, userId: want.userId };
      const current = { label: node.label, value: node.value, status: node.status, origin: node.origin, refEntityType: node.refEntityType, refEntityId: node.refEntityId, userId: node.userId };
      if (!isDeepStrictEqual(current, data)) changes.push({ id: node.id, data: { ...data, validTo: null } });
    }
    for (const part of chunks(changes, UPDATE_BATCH)) {
      await this.db.run(tenantId, async (tx) => {
        for (const c of part) await tx.knowledgeNode.update({ where: { id: c.id }, data: c.data });
      });
    }

    const edges = await this.edges(tenantId, graph, owned);
    return { created, updated: changes.length - obsoleted + edges, obsoleted };
  }

  private async edges(tenantId: string, graph: Graph, owned: { types: readonly NodeType[]; relations: readonly Relation[] }) {
    // Una relación puede apuntar a nodos de otra proyección: se buscan por su clave.
    const ends = new Set([...graph.edges.values()].flatMap((e) => [e.from, e.to]));
    const types = [...new Set([...owned.types, ...[...ends].map((id) => id.slice(0, id.indexOf(':')))])];
    const { nodes, current } = await this.db.run(tenantId, async (tx) => ({
      nodes: await tx.knowledgeNode.findMany({ where: { tenantId, type: { in: types } }, select: { id: true, type: true, key: true } }),
      current: await tx.knowledgeEdge.findMany({
        where: { tenantId, relation: { in: [...owned.relations] }, from: { type: { in: [...owned.types] } } },
        select: { id: true, fromId: true, toId: true, relation: true, status: true },
      }),
    }));
    const ids = new Map(nodes.map((n) => [idOf(n.type as NodeType, n.key), n.id]));
    const known = new Map(current.map((e) => [`${e.fromId}|${e.relation}|${e.toId}`, e]));
    const wanted = new Set<string>();
    const missing = [];
    const revived: string[] = [];
    for (const e of graph.edges.values()) {
      const [fromId, toId] = [ids.get(e.from), ids.get(e.to)];
      if (!fromId || !toId) continue;
      const key = `${fromId}|${e.relation}|${toId}`;
      wanted.add(key);
      const old = known.get(key);
      if (!old) missing.push({ tenantId, fromId, toId, relation: e.relation, evidenceId: e.evidenceId, status: 'CONFIRMED' as const, origin: 'SYSTEM' as const });
      else if (old.status === 'OBSOLETE') revived.push(old.id);
    }
    const gone = current.filter((e) => e.status !== 'OBSOLETE' && e.status !== 'REJECTED' && !wanted.has(`${e.fromId}|${e.relation}|${e.toId}`)).map((e) => e.id);
    for (const data of chunks(missing, BATCH)) await this.db.run(tenantId, (tx) => tx.knowledgeEdge.createMany({ data, skipDuplicates: true }));
    for (const [list, status] of [[revived, 'CONFIRMED'], [gone, 'OBSOLETE']] as const) {
      for (const part of chunks(list, BATCH)) await this.db.run(tenantId, (tx) => tx.knowledgeEdge.updateMany({ where: { id: { in: part } }, data: { status } }));
    }
    return revived.length;
  }
}
