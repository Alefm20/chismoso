import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { ContextBuilder } from '../src/modules/knowledge/context-builder.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service.js';
import { planData } from './helpers/plan-data.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { ownerSession, principalTenantId } from './helpers/owner-session.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { purgeAudit } from './helpers/purge-audit.js';

// Regresiones de la revisión del Cerebro: curar un nodo cura su relación con
// la persona (y entra en la memoria), la proyección no deshace correcciones y
// el agente no pisa nodos que no propuso.
describe('Knowledge review regressions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let tenantId: string;
  let knowledge: KnowledgeService;
  let builder: ContextBuilder;
  let projector: KnowledgeProjector;
  let ledger: KnowledgeLedger;
  const person = { kind: 'PERSON' as const, id: 'web', tenantId: '', userId: null };
  const agent = { kind: 'AGENT' as const, id: 'assistant', tenantId: '', userId: '' };
  let session: Awaited<ReturnType<typeof ownerSession>>;
  const system = { kind: 'SYSTEM' as const, tenantId: '', userId: null };

  async function wipe() {
    await prisma.knowledgeEvent.deleteMany({});
    await purgeAudit(prisma, { entityType: 'KnowledgeNode' });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
    await prisma.agentPlan.deleteMany({});
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = await createOwnerPrisma();
    tenantId = await principalTenantId(prisma);
    for (const actor of [person, agent, system]) actor.tenantId = tenantId;
    knowledge = app.get(KnowledgeService);
    builder = app.get(ContextBuilder);
    projector = app.get(KnowledgeProjector);
    ledger = app.get(KnowledgeLedger);
    session = await ownerSession();
    agent.userId = session.user.id;
    await wipe();
  });

  afterAll(async () => {
    await wipe();
    await session.cleanup();
    await app.close();
    await prisma.$disconnect();
  });

  it('proponer → confirmar → aparece como confirmado en la memoria del agente', async () => {
    const [item] = await knowledge.propose({ items: [{ type: 'Exclusion', label: 'WordPress' }] }, agent);
    expect((await builder.build({ ...agent, permissions: new Set() })).text).toMatch(/Sin confirmar[^\n]*\n- Exclusion: WordPress/);

    await knowledge.curate(item.id, { decision: 'CONFIRM' }, person);
    const edge = await prisma.knowledgeEdge.findFirstOrThrow({ where: { toId: item.id } });
    expect(edge.status).toBe('CONFIRMED');
    const { text } = await builder.build({ ...agent, permissions: new Set() });
    expect(text).toContain('Evitar: WordPress');
    expect(text).not.toMatch(/Sin confirmar/);
  });

  it('rechazar un nodo rechaza también su relación con la persona', async () => {
    const [item] = await knowledge.propose({ items: [{ type: 'Goal', label: 'Desarrollador PHP' }] }, agent);
    await knowledge.curate(item.id, { decision: 'REJECT' }, person);
    expect((await prisma.knowledgeEdge.findFirstOrThrow({ where: { toId: item.id } })).status).toBe('REJECTED');
  });

  it('un nodo de plan corregido a mano no vuelve a la versión de la fuente al reproyectar', async () => {
    const plan = await prisma.agentPlan.create({ data: planData({ title: 'Estudiar neveras' }) });
    await projector.projectPlan(tenantId, plan.id);
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { type: 'Plan', key: plan.id } });
    await knowledge.curate(node.id, { decision: 'CORRECT', label: 'Neveras de 7 pies' }, person);
    await projector.projectAll(tenantId);
    const after = await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: node.id } });
    expect(after).toMatchObject({ label: 'Neveras de 7 pies', status: 'CONFIRMED', origin: 'USER' });
  });

  it('el agente no pisa la etiqueta ni el valor de un nodo que creó el sistema', async () => {
    const tech = await knowledge.upsertNode(
      { type: 'Technology', key: 'svelte', label: 'Svelte', value: { from: 'plan' }, status: 'INFERRED', origin: 'ACTIVITY', refEntityType: 'AgentPlan', refEntityId: 'x' },
      system,
    );
    await knowledge.propose({ items: [{ type: 'Technology', label: 'svelte', reason: 'lo dijo' }] }, agent);
    const after = await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: tech.id } });
    expect(after).toMatchObject({ label: 'Svelte', value: { from: 'plan' }, refEntityType: 'AgentPlan', status: 'INFERRED' });
  });

  it('el extractor solo cuenta como ingerido lo que de verdad es nuevo', async () => {
    while ((await ledger.tick()).ingested > 0); // vacía el histórico de la base de test
    await prisma.auditEvent.create({ data: { actorType: 'PERSON', action: 'kgr.x', entityType: 'AgentPlan', entityId: 'p' } });
    expect((await ledger.tick()).ingested).toBe(1);
    const again = await ledger.tick();
    expect(again.ingested).toBe(0);
    await purgeAudit(prisma, { action: 'kgr.x' });
  });
});
