import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { agentSession } from './helpers/agent-session.js';
import { ownerSession, principalTenantId } from './helpers/owner-session.js';
import { purgeAudit } from './helpers/purge-audit.js';

// S4 · API del cerebro: resumen, listado, ficha, vecindario con layout,
// curación (solo web) y exportación graph.json.
describe('Knowledge API (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let session: Awaited<ReturnType<typeof ownerSession>>;
  let knowledge: KnowledgeService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  let agent: Awaited<ReturnType<typeof agentSession>>;
  const plugin = () => request.agent(app.getHttpServer()).set(agent.headers);
  const http = () => session.http(app);
  const system = { kind: 'SYSTEM' as const, tenantId: '', userId: null };
  const ids: Record<string, string> = {};

  async function cleanup() {
    await prisma.knowledgeEvent.deleteMany({ where: { type: 'KNOWLEDGE_PROPOSED' } });
    await purgeAudit(prisma, { entityType: 'KnowledgeNode' });
    await prisma.knowledgeEdge.deleteMany({});
    await prisma.knowledgeNode.deleteMany({});
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    session = await ownerSession();
    prisma = await createOwnerPrisma();
    const tenantId = await principalTenantId(prisma);
    for (const actor of [system]) actor.tenantId = tenantId;
    knowledge = app.get(KnowledgeService);
    await cleanup();
    agent = await agentSession(prisma, session.user, tenantId);

    const node = (type: 'Person' | 'Technology' | 'Skill' | 'Preference', key: string, label: string, status: 'CONFIRMED' | 'INFERRED' | 'REJECTED') =>
      knowledge.upsertNode({ type, key, label, status, origin: 'SYSTEM' }, system);
    ids.me = (await node('Person', 'me', 'Yo', 'CONFIRMED')).id;
    ids.ts = (await node('Technology', 'typescript', 'TypeScript', 'CONFIRMED')).id;
    ids.remote = (await node('Preference', 'pref:modality', 'Modalidad: REMOTE', 'INFERRED')).id;
    ids.acme = (await node('Skill', 'nota:acme', 'Acme', 'CONFIRMED')).id;
    ids.spam = (await node('Skill', 'nota:spam', 'Spam', 'REJECTED')).id;
    const edge = (fromId: string, toId: string, relation: 'USES_TECHNOLOGY' | 'PREFERS' | 'RELATES_TO') =>
      knowledge.upsertEdge({ fromId, toId, relation, status: 'CONFIRMED', origin: 'SYSTEM' }, system);
    await edge(ids.me, ids.ts, 'USES_TECHNOLOGY');
    await edge(ids.me, ids.remote, 'PREFERS');
    await edge(ids.me, ids.acme, 'RELATES_TO');
    await edge(ids.me, ids.spam, 'RELATES_TO');
    await edge(ids.acme, ids.ts, 'USES_TECHNOLOGY');
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
    await session.cleanup();
  });

  it('GET /knowledge/overview da totales, estados, tipos, recientes y evolución', async () => {
    const res = await http().get('/knowledge/overview').set('x-client-key', webKey()).expect(200);
    expect(res.body.totals).toEqual({ nodes: 5, edges: 5 });
    expect(res.body.byStatus).toMatchObject({ CONFIRMED: 3, INFERRED: 1, REJECTED: 1 });
    expect(res.body.byType[0]).toMatchObject({ type: 'Skill', total: 2 });
    expect(res.body.timeline).toHaveLength(30);
    expect(res.body.timeline.at(-1).SEMANTIC).toBe(5);
    expect(res.body.ledger).toHaveProperty('pending');
  });

  it('GET /knowledge/nodes filtra y busca', async () => {
    const res = await http().get('/knowledge/nodes?q=acm&type=Skill').set('x-client-key', webKey()).expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0]).toMatchObject({ label: 'Acme', _count: { incoming: 1, outgoing: 1 } });
    await http().get('/knowledge/nodes?status=NOPE').set('x-client-key', webKey()).expect(400);
  });

  it('GET /knowledge/nodes/:id/neighbors devuelve layout y oculta lo rechazado', async () => {
    const res = await http().get(`/knowledge/nodes/${ids.me}/neighbors?depth=1`).set('x-client-key', webKey()).expect(200);
    const labels = res.body.nodes.map((n: { label: string }) => n.label).sort();
    expect(labels).toEqual(['Acme', 'Modalidad: REMOTE', 'TypeScript', 'Yo']);
    const center = res.body.nodes.find((n: { id: string }) => n.id === ids.me);
    expect(center).toMatchObject({ depth: 0, x: 0, y: 0 });
    expect(res.body.edges).toHaveLength(3);

    const deep = await http()
      .get(`/knowledge/nodes/${ids.remote}/neighbors?depth=2&includeRejected=true`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(deep.body.nodes.map((n: { label: string }) => n.label)).toContain('Spam');
    expect(deep.body.nodes.find((n: { label: string }) => n.label === 'Acme').depth).toBe(2);
  });

  it('el layout separa los nodos aunque el anillo sea grande (sin solaparse)', async () => {
    const hub = await knowledge.upsertNode({ type: 'Plan', key: 'hub', label: 'Hub', status: 'CONFIRMED', origin: 'SYSTEM' }, system);
    for (let i = 0; i < 60; i++) {
      const n = await knowledge.upsertNode({ type: 'Skill', key: `nota:hub-${i}`, label: `C${i}`, status: 'CONFIRMED', origin: 'SYSTEM' }, system);
      await knowledge.upsertEdge({ fromId: hub.id, toId: n.id, relation: 'PRODUCED', status: 'CONFIRMED', origin: 'SYSTEM' }, system);
    }
    const res = await http().get(`/knowledge/nodes/${hub.id}/neighbors?depth=1&limit=150`).set('x-client-key', webKey()).expect(200);
    const ring = res.body.nodes.filter((n: { depth: number }) => n.depth === 1) as { x: number; y: number }[];
    expect(ring).toHaveLength(60);
    let min = Infinity;
    for (let i = 0; i < ring.length; i++)
      for (let j = i + 1; j < ring.length; j++) min = Math.min(min, Math.hypot(ring[i].x - ring[j].x, ring[i].y - ring[j].y));
    expect(min).toBeGreaterThanOrEqual(80);
    await prisma.knowledgeNode.deleteMany({ where: { OR: [{ key: 'hub' }, { key: { startsWith: 'nota:hub-' } }] } });
  });

  it('PATCH /knowledge/nodes/:id cura y deja historial en la ficha; el plugin no puede', async () => {
    await plugin()
      .patch(`/knowledge/nodes/${ids.remote}`)
      .send({ decision: 'CONFIRM' })
      .expect(403);
    const res = await http()
      .patch(`/knowledge/nodes/${ids.remote}`)
      .set('x-client-key', webKey())
      .send({ decision: 'CORRECT', label: 'Modalidad: HYBRID' })
      .expect(200);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', origin: 'USER', label: 'Modalidad: HYBRID' });

    const detail = await http().get(`/knowledge/nodes/${ids.remote}`).set('x-client-key', webKey()).expect(200);
    expect(detail.body.history[0]).toMatchObject({ action: 'knowledge.node.correct', actorType: 'PERSON' });
    expect(detail.body.incoming[0].from.label).toBe('Yo');
  });

  it('POST /knowledge/project solo desde la web', async () => {
    await plugin().post('/knowledge/project').expect(403);
  });

  it('GET /knowledge/export devuelve el graph.json', async () => {
    const res = await http().get('/knowledge/export').set('x-client-key', webKey()).expect(200);
    expect(res.headers['content-disposition']).toContain('chismoso-brain.json');
    expect(res.body).toMatchObject({ format: 'chismoso-brain/v1' });
    expect(res.body.nodes).toHaveLength(5);
    expect(res.body.edges).toHaveLength(5);
  });

  it('POST /knowledge/proposals: el agente propone PENDING; la web no puede; lo ya decidido vuelve como known', async () => {
    await http()
      .post('/knowledge/proposals')
      .set('x-client-key', webKey())
      .send({ items: [{ type: 'Exclusion', label: 'WordPress' }] })
      .expect(403);
    const res = await plugin()
      .post('/knowledge/proposals')
      .send({ items: [{ type: 'Exclusion', label: 'WordPress', reason: 'lo dijo en el chat' }, { type: 'Technology', label: 'TypeScript' }] })
      .expect(201);
    expect(res.body.items[0]).toMatchObject({ type: 'Exclusion', label: 'WordPress', status: 'PENDING', known: false });
    expect(res.body.items[1]).toMatchObject({ id: ids.ts, status: 'CONFIRMED', known: true });
    const edge = await prisma.knowledgeEdge.findFirstOrThrow({ where: { fromId: ids.me, toId: res.body.items[0].id } });
    expect(edge).toMatchObject({ relation: 'EXCLUDES', status: 'PENDING', origin: 'AGENT' });
    expect(await prisma.knowledgeEvent.count({ where: { type: 'KNOWLEDGE_PROPOSED', payload: { path: ['entityId'], equals: res.body.items[0].id } } })).toBe(1);
    await plugin()
      .post('/knowledge/proposals')
      .send({ items: [{ type: 'Plan', label: 'Acme' }] })
      .expect(400);
  });

  it('GET /knowledge/context devuelve la memoria compacta con foco', async () => {
    const res = await plugin().get('/knowledge/context?focus=acme').expect(200);
    expect(res.body.text).toContain('Tecnologías: TypeScript');
    expect(res.body.text).toContain('Relacionado con «acme»');
    expect(res.body.empty).toBe(false);
  });

  it('404 para un nodo que no existe', async () => {
    await http().get('/knowledge/nodes/00000000-0000-4000-8000-000000000000').set('x-client-key', webKey()).expect(404);
  });
});
