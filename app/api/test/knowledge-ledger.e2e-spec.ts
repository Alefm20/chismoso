import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { planData, stepData } from './helpers/plan-data.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { purgeAudit } from './helpers/purge-audit.js';

// S3 · Ledger y extractor: auditoría → KnowledgeEvent → cerebro, idempotente,
// con reintentos, y sin presentar un plan fallido como completado.
describe('Knowledge ledger (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ledger: KnowledgeLedger;
  let projector: KnowledgeProjector;

  async function cleanup() {
    await prisma.knowledgeEvent.deleteMany({});
    await purgeAudit(prisma, { entityType: 'KnowledgeNode' });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
    await purgeAudit(prisma, { action: { startsWith: 'kgl.' } });
    await prisma.agentPlan.deleteMany({});
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    ledger = app.get(KnowledgeLedger);
    projector = app.get(KnowledgeProjector);
    await cleanup();
    // Arranca con el cursor al día: solo cuenta lo que pasa en el test.
    await ledger.record('KNOWLEDGE_PROPOSED', { entityType: 'x', entityId: 'x' }, 'audit:seed', new Date());
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanup();
    await app.close();
  });

  const audit = (entityId: string) =>
    prisma.auditEvent.create({ data: { actorType: 'AGENT', action: 'kgl.plan', entityType: 'AgentPlan', entityId } });

  it('un plan auditado llega al cerebro una sola vez', async () => {
    const plan = await prisma.agentPlan.create({ data: planData({ title: 'Neveras KGL' }) });
    await audit(plan.id);

    const first = await ledger.tick();
    expect(first.processed).toBeGreaterThanOrEqual(1);
    const second = await ledger.tick();
    expect(second.ingested).toBe(0); // relee desde el cursor sin contar lo ya visto…
    expect(await prisma.knowledgeEvent.count({ where: { idempotencyKey: { startsWith: 'audit:' }, type: 'PLAN_CHANGED' } })).toBe(1); // …sin duplicar

    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { refEntityId: plan.id } });
    expect(node).toMatchObject({ type: 'Plan', status: 'CONFIRMED', label: 'Neveras KGL' });
  });

  it('un plan que no terminó bien se registra con su estado y sin resultado', async () => {
    const plan = await prisma.agentPlan.create({
      data: { ...planData({ title: 'Fallido KGL', status: 'NEEDS_ATTENTION', summary: 'a medias' }), steps: { create: [stepData(1)] } },
    });
    await audit(plan.id);
    await ledger.tick();
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'Plan', refEntityId: plan.id } });
    expect(node.value).toMatchObject({ status: 'NEEDS_ATTENTION' });
    expect(await prisma.knowledgeNode.count({ where: { type: 'PlanOutcome', refEntityId: plan.id } })).toBe(0);
  });

  it('la auditoría de otras entidades no entra al cerebro', async () => {
    await prisma.auditEvent.create({ data: { actorType: 'PERSON', action: 'kgl.x', entityType: 'AgentGoal', entityId: 'g' } });
    expect((await ledger.tick()).ingested).toBe(0);
  });

  it('un fallo al proyectar se reintenta y deja el error registrado', async () => {
    const spy = vi.spyOn(projector, 'projectPlan').mockRejectedValueOnce(new Error('boom'));
    await ledger.record('PLAN_CHANGED', { entityType: 'AgentPlan', entityId: 'p' }, 'test:retry');
    await ledger.processPending();
    let ev = await prisma.knowledgeEvent.findFirstOrThrow({ where: { idempotencyKey: 'test:retry' } });
    expect(ev).toMatchObject({ attempts: 1, error: 'boom', processedAt: null });

    await ledger.processPending();
    ev = await prisma.knowledgeEvent.findFirstOrThrow({ where: { idempotencyKey: 'test:retry' } });
    expect(ev.processedAt).not.toBeNull();
    expect(ev.error).toBeNull();
    spy.mockRestore();
  });
});
