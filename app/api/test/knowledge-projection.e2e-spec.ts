import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service.js';
import { planData, stepData } from './helpers/plan-data.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { principalTenantId } from './helpers/owner-session.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { purgeAudit } from './helpers/purge-audit.js';

// S2 · Proyección: lo que Chismoso ya sabe entra al cerebro sin duplicar,
// respetando lo que la persona curó (CA1).
describe('Knowledge projection (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let tenantId: string;
  let projector: KnowledgeProjector;
  let knowledge: KnowledgeService;
  let planId: string;
  let noteId: string;
  const person = { kind: 'PERSON' as const, id: 'web', tenantId: '', userId: null };

  async function wipeGraph() {
    await purgeAudit(prisma, { entityType: 'KnowledgeNode' });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
  }

  async function cleanup() {
    await wipeGraph();
    await prisma.agentPlan.deleteMany({});
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = await createOwnerPrisma();
    tenantId = await principalTenantId(prisma);
    for (const actor of [person]) actor.tenantId = tenantId;
    projector = app.get(KnowledgeProjector);
    knowledge = app.get(KnowledgeService);
    await cleanup();

    noteId = (await knowledge.upsertNode({ type: 'Learning', key: 'nota:kgp', label: 'Nota KGP', status: 'CONFIRMED', origin: 'USER' }, { kind: 'SYSTEM', tenantId, userId: null })).id;
    const report = { status: 'DONE', summary: 'ok', findings: [], refs: { KnowledgeNode: [noteId, '00000000-0000-4000-8000-00000000dead'] }, outOfScope: [] };
    planId = (
      await prisma.agentPlan.create({
        data: { ...planData({ title: 'Neveras KGP', status: 'DONE', summary: 'Hay tres marcas' }), steps: { create: [stepData(1, { status: 'DONE', report })] } },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  });

  it('proyecta la persona, el plan y su resultado con lo que produjo, y repetirla no duplica', async () => {
    await projector.projectAll(tenantId);
    const nodes1 = await prisma.knowledgeNode.count();
    const edges1 = await prisma.knowledgeEdge.count();
    const second = await projector.projectAll(tenantId);
    expect(await prisma.knowledgeNode.count()).toBe(nodes1);
    expect(await prisma.knowledgeEdge.count()).toBe(edges1);
    expect(second).toMatchObject({ nodes: 0, edges: 0 });

    expect(await prisma.knowledgeNode.count({ where: { type: 'Person', key: 'me' } })).toBe(1);
    const plan = await prisma.knowledgeNode.findFirstOrThrow({
      where: { type: 'Plan', refEntityId: planId },
      include: { outgoing: { include: { to: true } } },
    });
    expect(plan).toMatchObject({ label: 'Neveras KGP', status: 'CONFIRMED', origin: 'ACTIVITY', layer: 'EPISODIC' });
    // El id que no existe no crea nodo ni arista.
    expect(plan.outgoing.map((e) => `${e.relation}:${e.to.label}`)).toEqual(['PRODUCED:Nota KGP']);
    const outcome = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'PlanOutcome', refEntityId: planId } });
    expect(outcome).toMatchObject({ status: 'INFERRED', origin: 'AGENT' });
  });

  it('un resultado confirmado a mano sigue confirmado tras reproyectar', async () => {
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'PlanOutcome', refEntityId: planId } });
    await knowledge.curate(node.id, { decision: 'CONFIRM' }, person);
    await projector.projectAll(tenantId);
    expect((await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: node.id } })).status).toBe('CONFIRMED');
  });

  it('un nodo de plan rechazado a mano sigue rechazado tras reproyectar', async () => {
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'Plan', refEntityId: planId } });
    await knowledge.curate(node.id, { decision: 'REJECT' }, person);
    await projector.projectAll(tenantId);
    expect((await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: node.id } })).status).toBe('REJECTED');
  });

  it('si la entidad fuente desaparece, el nodo queda OBSOLETE (no se borra)', async () => {
    const tmp = await prisma.agentPlan.create({ data: planData({ title: 'Efímero KGP' }) });
    await projector.projectPlan(tenantId, tmp.id);
    await prisma.agentPlan.delete({ where: { id: tmp.id } });
    const res = await projector.projectAll(tenantId);
    expect(res.obsoleted).toBeGreaterThanOrEqual(1);
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { refEntityId: tmp.id } });
    expect(node.status).toBe('OBSOLETE');
    expect(node.validTo).not.toBeNull();
  });
});
