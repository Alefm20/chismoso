import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// S3 · Ledger y extractor: auditoría → KnowledgeEvent → cerebro, idempotente,
// con reintentos, y sin presentar una búsqueda fallida como completada.
describe('Knowledge ledger (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ledger: KnowledgeLedger;
  let projector: KnowledgeProjector;

  async function cleanup() {
    await prisma.knowledgeEvent.deleteMany({});
    await prisma.auditEvent.deleteMany({ where: { entityType: 'KnowledgeNode' } });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
    await prisma.auditEvent.deleteMany({ where: { action: { startsWith: 'kgl.' } } });
    await prisma.discoveryRun.deleteMany({ where: { searchDefinition: { name: { endsWith: 'KGL' } } } });
    await prisma.searchDefinition.deleteMany({ where: { name: { endsWith: 'KGL' } } });
    await prisma.professionalFact.deleteMany({ where: { content: { endsWith: 'KGL' } } });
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

  it('un hecho auditado llega al cerebro una sola vez', async () => {
    const profile = (await prisma.candidateProfile.findFirst()) ?? (await prisma.candidateProfile.create({ data: {} }));
    const fact = await prisma.professionalFact.create({
      data: { profileId: profile.id, kind: 'LANGUAGE', content: 'Inglés C1 KGL', origin: 'ORIGINAL_CV', status: 'CONFIRMED' },
    });
    await prisma.auditEvent.create({
      data: { actorType: 'PERSON', action: 'kgl.fact', entityType: 'ProfessionalFact', entityId: fact.id },
    });

    const first = await ledger.tick();
    expect(first.processed).toBeGreaterThanOrEqual(1);
    const second = await ledger.tick();
    expect(second.ingested).toBe(0); // relee desde el cursor sin contar lo ya visto…
    expect(await prisma.knowledgeEvent.count({ where: { idempotencyKey: { startsWith: 'audit:' }, type: 'PROFILE_FACT_CHANGED' } })).toBe(1); // …sin duplicar

    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { refEntityId: fact.id } });
    expect(node).toMatchObject({ type: 'Language', status: 'CONFIRMED' });
  });

  it('una ejecución FAILED se registra como fallida, nunca como completada', async () => {
    const source = await prisma.jobSource.findFirstOrThrow();
    const search = await prisma.searchDefinition.create({ data: { name: 'Búsqueda KGL', path: 'PORTAL' } });
    const run = await prisma.discoveryRun.create({
      data: { searchDefinitionId: search.id, sourceId: source.id, status: 'FAILED', finishedAt: new Date(), errorCount: 1 },
    });
    await ledger.tick();
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'SearchRun', refEntityId: run.id } });
    expect(node.label).toContain('falló');
    expect(node.value).toMatchObject({ status: 'FAILED' });
  });

  it('una ejecución en curso no entra al cerebro', async () => {
    const source = await prisma.jobSource.findFirstOrThrow();
    const search = await prisma.searchDefinition.findFirstOrThrow({ where: { name: 'Búsqueda KGL' } });
    const run = await prisma.discoveryRun.create({ data: { searchDefinitionId: search.id, sourceId: source.id } });
    await ledger.tick();
    expect(await prisma.knowledgeNode.count({ where: { refEntityId: run.id } })).toBe(0);
  });

  it('un fallo al proyectar se reintenta y deja el error registrado', async () => {
    const spy = vi.spyOn(projector, 'projectSkills').mockRejectedValueOnce(new Error('boom'));
    await ledger.record('PROFILE_SKILLS_CHANGED', { entityType: 'CandidateSkill', entityId: 'p' }, 'test:retry');
    await ledger.processPending();
    let ev = await prisma.knowledgeEvent.findUniqueOrThrow({ where: { idempotencyKey: 'test:retry' } });
    expect(ev).toMatchObject({ attempts: 1, error: 'boom', processedAt: null });

    await ledger.processPending();
    ev = await prisma.knowledgeEvent.findUniqueOrThrow({ where: { idempotencyKey: 'test:retry' } });
    expect(ev.processedAt).not.toBeNull();
    expect(ev.error).toBeNull();
    spy.mockRestore();
  });
});
