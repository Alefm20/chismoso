import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// S2 · Proyección: lo que FindWork ya sabe entra al cerebro sin duplicar,
// respetando lo que la persona curó (CA1).
describe('Knowledge projection (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let projector: KnowledgeProjector;
  let knowledge: KnowledgeService;
  let profileId: string;
  let factId: string;
  let companyId: string;
  let searchId: string;
  const person = { kind: 'PERSON' as const, id: 'web' };

  async function wipeGraph() {
    await prisma.auditEvent.deleteMany({ where: { entityType: 'KnowledgeNode' } });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
  }

  async function cleanup() {
    await wipeGraph();
    await prisma.companyTarget.deleteMany({ where: { company: { name: { endsWith: 'KGP' } } } });
    await prisma.company.deleteMany({ where: { name: { endsWith: 'KGP' } } });
    await prisma.searchDefinition.deleteMany({ where: { name: { endsWith: 'KGP' } } });
    await prisma.professionalFact.deleteMany({ where: { content: { endsWith: 'KGP' } } });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    projector = app.get(KnowledgeProjector);
    knowledge = app.get(KnowledgeService);
    await cleanup();

    const profile = (await prisma.candidateProfile.findFirst()) ?? (await prisma.candidateProfile.create({ data: {} }));
    profileId = profile.id;
    factId = (
      await prisma.professionalFact.create({
        data: { profileId, kind: 'EXPERIENCE', content: '3 años en Next.js KGP', origin: 'EXTRACTED_AI', status: 'PENDING_REVIEW' },
      })
    ).id;
    searchId = (
      await prisma.searchDefinition.create({
        data: { name: 'Frontend remoto KGP', path: 'PORTAL', technologies: ['React'] },
      })
    ).id;
    companyId = (await prisma.company.create({ data: { name: 'Acme KGP' } })).id;
    await prisma.companyTarget.create({ data: { companyId, path: 'WEB_PROSPECTING', searchDefinitionId: searchId } });
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('proyecta perfil, búsquedas y empresas con sus relaciones, y repetirla no duplica', async () => {
    await projector.projectAll();
    const nodes1 = await prisma.knowledgeNode.count();
    const edges1 = await prisma.knowledgeEdge.count();
    const second = await projector.projectAll();
    expect(await prisma.knowledgeNode.count()).toBe(nodes1);
    expect(await prisma.knowledgeEdge.count()).toBe(edges1);
    expect(second).toMatchObject({ nodes: 0, edges: 0 });

    const fact = await prisma.knowledgeNode.findFirstOrThrow({ where: { refEntityType: 'ProfessionalFact', refEntityId: factId } });
    expect(fact).toMatchObject({ type: 'Experience', status: 'PENDING', origin: 'DOCUMENT', layer: 'SEMANTIC' });

    const search = await prisma.knowledgeNode.findFirstOrThrow({
      where: { type: 'Search', refEntityId: searchId },
      include: { outgoing: { include: { to: true } } },
    });
    const rels = search.outgoing.map((e) => `${e.relation}:${e.to.label}`);
    expect(rels).toEqual(expect.arrayContaining(['FOUND:Acme KGP', 'USES_TECHNOLOGY:React']));
  });

  it('curar un nodo de hecho lo aplica al ProfessionalFact y la proyección no lo revierte', async () => {
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { refEntityId: factId } });
    await knowledge.curate(node.id, { decision: 'CONFIRM' }, person);
    expect((await prisma.professionalFact.findUniqueOrThrow({ where: { id: factId } })).status).toBe('CONFIRMED');
    await projector.projectAll();
    expect((await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: node.id } })).status).toBe('CONFIRMED');
  });

  it('un nodo de empresa rechazado a mano sigue rechazado tras reproyectar', async () => {
    const company = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'Company', refEntityId: companyId } });
    await knowledge.curate(company.id, { decision: 'REJECT' }, person);
    await projector.projectAll();
    expect((await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: company.id } })).status).toBe('REJECTED');
  });

  it('si la entidad fuente desaparece, el nodo queda OBSOLETE (no se borra)', async () => {
    const tmp = await prisma.professionalFact.create({
      data: { profileId, kind: 'SKILL', content: 'Liderazgo KGP', origin: 'ORIGINAL_CV', status: 'CONFIRMED' },
    });
    await projector.projectFact(tmp.id);
    await prisma.professionalFact.delete({ where: { id: tmp.id } });
    const res = await projector.projectAll();
    expect(res.obsoleted).toBeGreaterThanOrEqual(1);
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { refEntityId: tmp.id } });
    expect(node.status).toBe('OBSOLETE');
    expect(node.validTo).not.toBeNull();
  });
});
