import { describe, expect, it, vi } from 'vitest';
import { fakeTenantDb, TENANT, PERSON } from '../../core/prisma/fake-tenant-db.js';
import { KnowledgeProjector } from './knowledge.projector.js';
import type { MarketProjector } from './market.projector.js';
import { KNOWLEDGE_EVENT_TYPES, KnowledgeLedger } from './knowledge.ledger.js';
import { LAYER_BY_TYPE, NODE_TYPES, RELATIONS } from './knowledge.catalog.js';

// Cerebro y fuentes en memoria: lo justo que usa projectPlan.
function setup(plan: Record<string, any> | null, existing: string[] = []) {
  const nodes = new Map<string, any>();
  const edges = new Map<string, any>();
  for (const id of existing) nodes.set(`Learning:${id}`, { id, type: 'Learning', key: id });
  const knowledge: any = {
    upsertNode: vi.fn(async (input: any) => {
      const n = { id: `n:${input.type}:${input.key}`, ...input };
      nodes.set(`${input.type}:${input.key}`, n);
      return n;
    }),
    upsertEdge: vi.fn(async (input: any) => {
      const e = { ...input };
      edges.set(`${input.fromId}|${input.relation}|${input.toId}`, e);
      return e;
    }),
    obsoleteByRef: vi.fn(async (_tenantId: string, t: string, id: string) => {
      let c = 0;
      for (const n of nodes.values()) if (n.refEntityType === t && n.refEntityId === id) {
        n.status = 'OBSOLETE';
        c++;
      }
      return c;
    }),
  };
  const prisma: any = {
    agentPlan: { findUnique: vi.fn(async () => plan) },
    knowledgeNode: {
      findMany: vi.fn(async ({ where }: any) => [...nodes.values()].filter((n) => where.id.in.includes(n.id)).map((n) => ({ id: n.id }))),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const n = nodes.get(`${where.type}:${where.key}`);
        if (n && n.status !== 'OBSOLETE') Object.assign(n, data);
        return { count: n ? 1 : 0 };
      }),
    },
    knowledgeEdge: {
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const e of edges.values())
          if (e.fromId === where.fromId && e.relation === where.relation && e.status !== 'OBSOLETE') {
            Object.assign(e, data);
            count++;
          }
        return { count };
      }),
    },
  };
  return { projector: new KnowledgeProjector(fakeTenantDb(prisma), knowledge, {} as MarketProjector), nodes, edges, knowledge, prisma };
}

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const plan = (over: Record<string, any> = {}) => ({
  id: 'p1',
  title: 'Estudio de neveras',
  skill: 'mercado',
  scope: 'neveras',
  origin: 'CHAT',
  status: 'PROPOSED',
  summary: null,
  contemplates: ['buscar'],
  claudeCalls: 0,
  approvedAt: null,
  finishedAt: null,
  steps: [
    { order: 1, subagentType: 'researcher', status: 'PENDING', report: null },
    { order: 2, subagentType: 'writer', status: 'PENDING', report: null },
  ],
  ...over,
});

describe('catálogo y ledger', () => {
  it('registra PLAN_CHANGED, Plan, PlanOutcome y PRODUCED', () => {
    expect(KNOWLEDGE_EVENT_TYPES).toContain('PLAN_CHANGED');
    expect(NODE_TYPES).toContain('Plan');
    expect(NODE_TYPES).toContain('PlanOutcome');
    expect(RELATIONS).toContain('PRODUCED');
    expect(LAYER_BY_TYPE.Plan).toBe('EPISODIC');
    expect(LAYER_BY_TYPE.PlanOutcome).toBe('STRATEGIC');
  });
});

describe('projectPlan', () => {
  it('PROPOSED: nodo EPISODIC plan con pasos y sin outcome', async () => {
    const { projector, nodes } = setup(plan());
    await projector.projectPlan(TENANT, 'p1');
    const n = nodes.get('Plan:p1');
    expect(n).toMatchObject({ label: 'Estudio de neveras', status: 'CONFIRMED', origin: 'ACTIVITY', refEntityType: 'AgentPlan', refEntityId: 'p1' });
    expect(n.value.steps).toEqual([
      { order: 1, subagentType: 'researcher', status: 'PENDING' },
      { order: 2, subagentType: 'writer', status: 'PENDING' },
    ]);
    expect(nodes.has('PlanOutcome:p1')).toBe(false);
  });

  it('APPROVED refleja approvedAt y estado', async () => {
    const at = new Date('2026-12-01T10:00:00Z');
    const { projector, nodes } = setup(plan({ status: 'APPROVED', approvedAt: at }));
    await projector.projectPlan(TENANT, 'p1');
    expect(nodes.get('Plan:p1').value).toMatchObject({ status: 'APPROVED', approvedAt: at.toISOString(), finishedAt: null });
  });

  it('DONE con summary: PlanOutcome INFERRED/AGENT con conteos y aristas solo a nodos existentes', async () => {
    const reports = [
      { status: 'DONE', summary: 'x', findings: [], refs: { KnowledgeNode: [U(1), U(3), U(9)] } },
    ];
    const { projector, nodes, edges } = setup(
      plan({
        status: 'DONE',
        summary: 'Hecho',
        finishedAt: new Date('2026-12-02T10:00:00Z'),
        steps: [{ order: 1, subagentType: 'researcher', status: 'DONE', report: reports[0] }],
      }),
      [U(1), U(3)],
    );
    await projector.projectPlan(TENANT, 'p1');
    const o = nodes.get('PlanOutcome:p1');
    expect(o).toMatchObject({ status: 'INFERRED', origin: 'AGENT', refEntityType: 'AgentPlan', refEntityId: 'p1' });
    expect(o.value).toMatchObject({ skill: 'mercado', summary: 'Hecho', results: { KnowledgeNode: 3 } });
    const keys = [...edges.keys()];
    expect(keys).toEqual([`n:Plan:p1|PRODUCED|${U(1)}`, `n:Plan:p1|PRODUCED|${U(3)}`]);
    expect(nodes.size).toBe(2 + 2 + 0); // existentes + plan + PlanOutcome, sin inventar
  });

  it('es idempotente', async () => {
    const { projector, nodes, edges } = setup(
      plan({ status: 'DONE', summary: 's', steps: [{ order: 1, subagentType: 'a', status: 'DONE', report: { refs: { KnowledgeNode: [U(5)] } } }] }),
      [U(5)],
    );
    await projector.projectPlan(TENANT, 'p1');
    const n = nodes.size;
    const e = edges.size;
    await projector.projectPlan(TENANT, 'p1');
    expect([nodes.size, edges.size]).toEqual([n, e]);
    expect(e).toBe(1);
  });

  it.each(['REJECTED', 'EXPIRED', 'CANCELLED'])('%s deja el nodo OBSOLETE sin aristas', async (status) => {
    const { projector, nodes, edges } = setup(plan({ status, steps: [] }));
    await projector.projectPlan(TENANT, 'p1');
    expect(nodes.get('Plan:p1').status).toBe('OBSOLETE');
    expect(edges.size).toBe(0);
  });

  it('plan desaparecido: obsoleta por referencia', async () => {
    const { projector, knowledge } = setup(null);
    await projector.projectPlan(TENANT, 'gone');
    expect(knowledge.obsoleteByRef).toHaveBeenCalledWith(TENANT, 'AgentPlan', 'gone');
  });
});

const doneWith = (refs: unknown, extra: Record<string, any> = {}) =>
  plan({ status: 'DONE', summary: 's', steps: [{ order: 1, subagentType: 'a', status: 'DONE', report: { refs } }], ...extra });

describe('projectPlan: refs no confiables', () => {
  it.each([
    ['report null', null],
    ['report string', 'x'],
    ['refs null', { refs: null }],
    ['refs string', { refs: 'x' }],
    ['refs array', { refs: [1, 2] }],
    ['tipo con valor objeto', { refs: { KnowledgeNode: { a: 1 } } }],
    ['tipo con valor null', { refs: { KnowledgeNode: null } }],
    ['tipo con valor no array', { refs: { KnowledgeNode: 'x' } }],
  ])('%s no rompe ni crea aristas', async (_n, report) => {
    const p = plan({ status: 'DONE', summary: 's', steps: [{ order: 1, subagentType: 'a', status: 'DONE', report }] });
    const { projector, edges, nodes } = setup(p);
    await expect(projector.projectPlan(TENANT, 'p1')).resolves.toBe(1);
    expect(edges.size).toBe(0);
    expect(nodes.get('PlanOutcome:p1').value.results).toEqual({});
  });

  it('ignora ids no string o no uuid', async () => {
    const { projector, nodes } = setup(doneWith({ KnowledgeNode: [1, null, {}, 'abc', "x' OR 1=1", U(1)] }));
    await projector.projectPlan(TENANT, 'p1');
    expect(nodes.get('PlanOutcome:p1').value.results).toEqual({ KnowledgeNode: 1 });
  });

  it('ignora tipos desconocidos, incluido __proto__', async () => {
    const refs = JSON.parse(`{"__proto__": ["${U(1)}"], "constructor": ["${U(1)}"], "Foo": ["${U(1)}"], "KnowledgeNode": ["${U(2)}"]}`);
    const { projector, nodes } = setup(doneWith(refs));
    await projector.projectPlan(TENANT, 'p1');
    const results = nodes.get('PlanOutcome:p1').value.results;
    expect(results).toEqual({ KnowledgeNode: 1 });
    expect(Object.getPrototypeOf(results)).toBe(Object.prototype);
    expect(({} as any).polluted).toBeUndefined();
  });

  it('1000 ids quedan en 50 y se busca con un solo findMany', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => U(i + 1));
    const { projector, nodes, prisma } = setup(doneWith({ KnowledgeNode: [...ids, ...ids] }));
    await projector.projectPlan(TENANT, 'p1');
    expect(nodes.get('PlanOutcome:p1').value.results).toEqual({ KnowledgeNode: 50 });
    expect(prisma.knowledgeNode.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.knowledgeNode.findMany.mock.calls[0][0].where.id.in).toHaveLength(50);
  });

  it('recorta summary a 2000 caracteres', async () => {
    const { projector, nodes } = setup(doneWith({}, { summary: 'x'.repeat(5000) }));
    await projector.projectPlan(TENANT, 'p1');
    expect(nodes.get('PlanOutcome:p1').value.summary).toHaveLength(2000);
  });

  it('un plan que se cita a sí mismo no se enlaza consigo', async () => {
    const { projector, edges, knowledge } = setup(doneWith({ KnowledgeNode: [U(1), U(2)] }), [U(2)]);
    const upsert = knowledge.upsertNode.getMockImplementation();
    knowledge.upsertNode.mockImplementation(async (input: any) => {
      const n = await upsert(input);
      if (input.type === 'Plan') n.id = U(1);
      return n;
    });
    await projector.projectPlan(TENANT, 'p1');
    expect([...edges.keys()]).toEqual([`${U(1)}|PRODUCED|${U(2)}`]);
  });
});

describe('projectPlan: bajas', () => {
  it('un plan que deja de estar DONE obsoleta PlanOutcome y sus aristas', async () => {
    const existing = [U(1)];
    const { projector, nodes, edges, prisma } = setup(doneWith({ KnowledgeNode: [U(1)] }), existing);
    await projector.projectPlan(TENANT, 'p1');
    expect([...edges.values()].map((e) => e.status)).toEqual(['INFERRED']);
    const { projector: p2 } = { projector };
    // el plan vuelve a otro estado: se reutiliza el mismo cerebro cambiando la fuente
    prisma.agentPlan.findUnique = async () => plan({ status: 'RUNNING' });
    await p2.projectPlan(TENANT, 'p1');
    expect(nodes.get('PlanOutcome:p1').status).toBe('OBSOLETE');
    expect([...edges.values()].map((e) => e.status)).toEqual(['OBSOLETE']);
  });

  it('un plan rechazado obsoleta también sus aristas PRODUCED', async () => {
    const { projector, nodes, edges, prisma } = setup(doneWith({ KnowledgeNode: [U(1)] }), [U(1)]);
    await projector.projectPlan(TENANT, 'p1');
    prisma.agentPlan.findUnique = async () => plan({ status: 'REJECTED' });
    await projector.projectPlan(TENANT, 'p1');
    expect(nodes.get('Plan:p1').status).toBe('OBSOLETE');
    expect(nodes.get('PlanOutcome:p1').status).toBe('OBSOLETE');
    expect([...edges.values()].map((e) => e.status)).toEqual(['OBSOLETE']);
  });
});

describe('ledger: PLAN_CHANGED', () => {
  it('recorre las empresas activas y el fallo de una no detiene a la otra', async () => {
    const seen: string[] = [];
    const ledger = new KnowledgeLedger(fakeTenantDb({}, ['mala', 'buena']), {} as any, {} as MarketProjector);
    vi.spyOn(ledger, 'ingestStudy').mockResolvedValue(0);
    vi.spyOn(ledger, 'ingestAudit').mockImplementation(async (t) => {
      if (t === 'mala') throw new Error('x');
      return 2;
    });
    vi.spyOn(ledger, 'processPending').mockImplementation(async (t) => (seen.push(t), { processed: 1, failed: 0 }));
    expect(await ledger.tick()).toEqual({ ingested: 2, processed: 1, failed: 0 });
    expect(seen).toEqual(['buena']);
  });

  it('se despacha a projectPlan con el entityId', async () => {
    const projectPlan = vi.fn(async () => 1);
    const prisma: any = {
      knowledgeEvent: {
        findMany: vi.fn(async () => [{ id: 'e1', tenantId: TENANT, type: 'PLAN_CHANGED', payload: { entityType: 'AgentPlan', entityId: 'p1' } }]),
        update: vi.fn(async () => ({})),
      },
    };
    const ledger = new KnowledgeLedger(fakeTenantDb(prisma), { projectPlan } as any, {} as MarketProjector);
    expect(await ledger.processPending(TENANT)).toEqual({ processed: 1, failed: 0 });
    expect(projectPlan).toHaveBeenCalledWith(TENANT, 'p1');
  });

  it('la auditoría de AgentPlan se ingiere como PLAN_CHANGED', async () => {
    const prisma: any = {
      knowledgeEvent: { findFirst: vi.fn(async () => null), createMany: vi.fn(async () => ({ count: 1 })) },
      auditEvent: { findMany: vi.fn(async () => [{ id: 'a1', tenantId: TENANT, userId: PERSON, entityType: 'AgentPlan', entityId: 'p1', action: 'x', occurredAt: new Date() }]) },
    };
    const ledger = new KnowledgeLedger(fakeTenantDb(prisma), {} as any, {} as MarketProjector);
    await ledger.ingestAudit(TENANT);
    expect(prisma.knowledgeEvent.createMany.mock.calls[0][0].data[0]).toMatchObject({ type: 'PLAN_CHANGED', userId: PERSON });
  });
});
