import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { ContextBuilder } from '../src/modules/knowledge/context-builder.js';
import { KnowledgeLedger } from '../src/modules/knowledge/knowledge.ledger.js';
import { KnowledgeProjector } from '../src/modules/knowledge/knowledge.projector.js';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Regresiones de la revisión del Cerebro: curar un nodo cura su relación con
// la persona (y entra en la memoria), la proyección no deshace correcciones y
// el agente no pisa nodos que no propuso.
describe('Knowledge review regressions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let knowledge: KnowledgeService;
  let builder: ContextBuilder;
  let projector: KnowledgeProjector;
  let ledger: KnowledgeLedger;
  const person = { kind: 'PERSON' as const, id: 'web' };
  const agent = { kind: 'AGENT' as const, id: 'assistant' };
  const system = { kind: 'SYSTEM' as const };

  async function wipe() {
    await prisma.knowledgeEvent.deleteMany({});
    await prisma.auditEvent.deleteMany({ where: { entityType: 'KnowledgeNode' } });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
    await prisma.jobPreference.deleteMany({});
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    knowledge = app.get(KnowledgeService);
    builder = app.get(ContextBuilder);
    projector = app.get(KnowledgeProjector);
    ledger = app.get(KnowledgeLedger);
    await wipe();
  });

  afterAll(async () => {
    await wipe();
    await app.close();
  });

  it('proponer → confirmar → aparece como confirmado en la memoria del agente', async () => {
    const [item] = await knowledge.propose({ items: [{ type: 'Exclusion', label: 'WordPress' }] }, agent);
    expect((await builder.build()).text).toMatch(/Sin confirmar[^\n]*\n- Exclusion: WordPress/);

    await knowledge.curate(item.id, { decision: 'CONFIRM' }, person);
    const edge = await prisma.knowledgeEdge.findFirstOrThrow({ where: { toId: item.id } });
    expect(edge.status).toBe('CONFIRMED');
    const { text } = await builder.build();
    expect(text).toContain('Evitar: WordPress');
    expect(text).not.toMatch(/Sin confirmar/);
  });

  it('rechazar un nodo rechaza también su relación con la persona', async () => {
    const [item] = await knowledge.propose({ items: [{ type: 'Goal', label: 'Desarrollador PHP' }] }, agent);
    await knowledge.curate(item.id, { decision: 'REJECT' }, person);
    expect((await prisma.knowledgeEdge.findFirstOrThrow({ where: { toId: item.id } })).status).toBe('REJECTED');
  });

  it('una preferencia corregida a mano no vuelve a la versión de la fuente al reproyectar', async () => {
    const profile = (await prisma.candidateProfile.findFirst()) ?? (await prisma.candidateProfile.create({ data: {} }));
    await prisma.jobPreference.create({ data: { profileId: profile.id, data: { modality: 'REMOTE' }, confirmedFields: [] } });
    await projector.projectPreferences();
    const node = await prisma.knowledgeNode.findFirstOrThrow({ where: { key: 'pref:modality' } });
    expect(node.status).toBe('INFERRED');

    await knowledge.curate(node.id, { decision: 'CORRECT', label: 'Remoto 100%' }, person);
    await projector.projectPreferences();
    const after = await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: node.id } });
    expect(after).toMatchObject({ label: 'Remoto 100%', status: 'CONFIRMED' });
    const edge = await prisma.knowledgeEdge.findFirstOrThrow({ where: { toId: node.id } });
    expect(edge.status).toBe('CONFIRMED');
    expect((await builder.build()).text).toContain('Prefiere: Remoto 100%');
  });

  it('el agente no pisa la etiqueta ni el valor de un nodo que creó el sistema', async () => {
    const tech = await knowledge.upsertNode(
      { type: 'Technology', key: 'svelte', label: 'Svelte', value: { from: 'search' }, status: 'INFERRED', origin: 'ACTIVITY', refEntityType: 'SearchDefinition', refEntityId: 'x' },
      system,
    );
    await knowledge.propose({ items: [{ type: 'Technology', label: 'svelte', reason: 'lo dijo' }] }, agent);
    const after = await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: tech.id } });
    expect(after).toMatchObject({ label: 'Svelte', value: { from: 'search' }, refEntityType: 'SearchDefinition', status: 'INFERRED' });
  });

  it('el extractor solo cuenta como ingerido lo que de verdad es nuevo', async () => {
    while ((await ledger.tick()).ingested > 0); // vacía el histórico de la base de test
    await prisma.auditEvent.create({ data: { actorType: 'PERSON', action: 'kgr.x', entityType: 'JobPreference', entityId: 'p' } });
    expect((await ledger.tick()).ingested).toBe(1);
    const again = await ledger.tick();
    expect(again.ingested).toBe(0);
    await prisma.auditEvent.deleteMany({ where: { action: 'kgr.x' } });
  });
});
