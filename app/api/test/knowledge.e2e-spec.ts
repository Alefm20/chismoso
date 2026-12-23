import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { principalTenantId } from './helpers/owner-session.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { purgeAudit } from './helpers/purge-audit.js';

// S1 · Cerebro: upserts idempotentes, RULE-016 (el agente no confirma ni pisa
// decisiones de la persona) y curación auditada.
describe('Knowledge service (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let knowledge: KnowledgeService;
  const person = { kind: 'PERSON' as const, id: 'web', tenantId: '', userId: null };
  const agent = { kind: 'AGENT' as const, id: 'assistant', tenantId: '', userId: null };
  const system = { kind: 'SYSTEM' as const, tenantId: '', userId: null };

  async function cleanup() {
    const nodes = await prisma.knowledgeNode.findMany({ where: { key: { startsWith: 'kgt-' } }, select: { id: true } });
    await purgeAudit(prisma, { entityType: 'KnowledgeNode', entityId: { in: nodes.map((n) => n.id) } });
    await prisma.knowledgeNode.deleteMany({ where: { key: { startsWith: 'kgt-' } } });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = await createOwnerPrisma();
    const tenantId = await principalTenantId(prisma);
    for (const actor of [person, agent, system]) actor.tenantId = tenantId;
    knowledge = app.get(KnowledgeService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
  });

  it('upsertNode es idempotente por (type, key)', async () => {
    const input = { type: 'Technology' as const, key: 'kgt-ts', label: 'TypeScript', status: 'CONFIRMED' as const, origin: 'DOCUMENT' as const };
    const a = await knowledge.upsertNode(input, system);
    const b = await knowledge.upsertNode({ ...input, label: 'TypeScript 5' }, system);
    expect(b.id).toBe(a.id);
    expect(b.label).toBe('TypeScript 5');
    expect(b.layer).toBe('SEMANTIC');
    expect(await prisma.knowledgeNode.count({ where: { key: 'kgt-ts' } })).toBe(1);
  });

  it('el agente no puede crear conocimiento confirmado (RULE-016)', async () => {
    await expect(
      knowledge.upsertNode({ type: 'Preference', key: 'kgt-remote', label: 'Remoto', status: 'CONFIRMED', origin: 'AGENT' }, agent),
    ).rejects.toThrow(/solo puede proponer/);
  });

  it('el agente propone PENDING, queda auditado y no pisa un rechazo de la persona', async () => {
    const node = await knowledge.upsertNode(
      { type: 'Exclusion', key: 'kgt-wordpress', label: 'No trabajar con WordPress', status: 'PENDING', origin: 'AGENT' },
      agent,
    );
    expect(node.status).toBe('PENDING');
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: node.id, action: 'knowledge.node.created' } });
    expect(audit?.actorType).toBe('AGENT');

    await knowledge.curate(node.id, { decision: 'REJECT' }, person);
    const again = await knowledge.upsertNode(
      { type: 'Exclusion', key: 'kgt-wordpress', label: 'Evitar WordPress', status: 'PENDING', origin: 'AGENT' },
      agent,
    );
    expect(again.status).toBe('REJECTED');
    expect(again.label).toBe('No trabajar con WordPress');
  });

  it('lo que quedó obsoleto sin que lo decidiera la persona se puede volver a proponer; lo que ella marcó obsoleto, no', async () => {
    const me = await knowledge.upsertNode({ type: 'Person', key: 'me', label: 'Yo', status: 'CONFIRMED', origin: 'SYSTEM' }, system);
    const old = (label: string) => ({ type: 'Technology' as const, key: label, label: 'Antiguo', status: 'CONFIRMED' as const, origin: 'DOCUMENT' as const, refEntityType: 'Retirada', refEntityId: '1' });
    const auto = await knowledge.upsertNode(old('kgt-auto'), system);
    await knowledge.upsertEdge({ fromId: me.id, toId: auto.id, relation: 'USES_TECHNOLOGY', status: 'CONFIRMED', origin: 'DOCUMENT' }, system);
    await prisma.knowledgeNode.update({ where: { id: auto.id }, data: { status: 'OBSOLETE', validTo: new Date() } });
    const byPerson = await knowledge.upsertNode(old('kgt-mano'), system);
    await knowledge.curate(byPerson.id, { decision: 'OBSOLETE' }, person);

    const [a, b] = await knowledge.propose({ items: [{ type: 'Technology', label: 'kgt-auto' }, { type: 'Technology', label: 'kgt-mano' }] }, agent);
    expect(a).toMatchObject({ id: auto.id, status: 'PENDING', known: false });
    expect(b).toMatchObject({ id: byPerson.id, status: 'OBSOLETE', known: true });
    expect(await prisma.knowledgeNode.findUniqueOrThrow({ where: { id: auto.id } })).toMatchObject({
      label: 'kgt-auto', origin: 'AGENT', validTo: null, refEntityType: null, refEntityId: null,
    });
    // La relación con la persona vuelve a estar sin confirmar: no entra como hecho en la memoria.
    expect((await prisma.knowledgeEdge.findFirstOrThrow({ where: { fromId: me.id, toId: auto.id } })).status).toBe('PENDING');
    const audit = await prisma.auditEvent.findFirst({ where: { entityId: auto.id, action: 'knowledge.node.reproposed' } });
    expect(audit?.actorType).toBe('AGENT');
  });

  it('curate: confirmar, corregir y marcar obsoleto dejan before/after en auditoría', async () => {
    const node = await knowledge.upsertNode(
      { type: 'Preference', key: 'kgt-modalidad', label: 'Híbrido', status: 'INFERRED', origin: 'AGENT' },
      agent,
    );
    const corrected = await knowledge.curate(node.id, { decision: 'CORRECT', label: 'Remoto' }, person);
    expect(corrected).toMatchObject({ status: 'CONFIRMED', origin: 'USER', label: 'Remoto' });

    const obsolete = await knowledge.curate(node.id, { decision: 'OBSOLETE' }, person);
    expect(obsolete.status).toBe('OBSOLETE');
    expect(obsolete.validTo).not.toBeNull();

    const events = await prisma.auditEvent.findMany({ where: { entityId: node.id }, orderBy: { occurredAt: 'asc' } });
    expect(events.map((e) => e.action)).toEqual([
      'knowledge.node.created',
      'knowledge.node.correct',
      'knowledge.node.obsolete',
    ]);
    // Sin confirmar no lo veía todo el mundo: su texto no va a la auditoría; el corregido, sí.
    expect(events[1].before).toEqual({ status: 'INFERRED' });
    expect(events[1].after).toMatchObject({ status: 'CONFIRMED', label: 'Remoto' });
    expect(events[2].before).toMatchObject({ status: 'CONFIRMED', label: 'Remoto' });
  });

  it('el nodo raíz Persona no se cura (dejaría el grafo sin raíz)', async () => {
    const me = await knowledge.upsertNode({ type: 'Person', key: 'kgt-root', label: 'Yo', status: 'CONFIRMED', origin: 'SYSTEM' }, system);
    await expect(knowledge.curate(me.id, { decision: 'REJECT' }, person)).rejects.toThrow(/raíz/);
  });

  it('curate solo lo hace la persona', async () => {
    const node = await knowledge.upsertNode({ type: 'Goal', key: 'kgt-goal', label: 'Frontend senior', status: 'PENDING', origin: 'AGENT' }, agent);
    await expect(knowledge.curate(node.id, { decision: 'CONFIRM' }, agent)).rejects.toThrow(/solo la persona/);
  });

  it('upsertEdge es idempotente y rechaza relaciones desconocidas o reflexivas', async () => {
    const me = await knowledge.upsertNode({ type: 'Person', key: 'kgt-me', label: 'Yo', status: 'CONFIRMED', origin: 'SYSTEM' }, system);
    const ts = await knowledge.upsertNode({ type: 'Technology', key: 'kgt-ts', label: 'TypeScript', status: 'CONFIRMED', origin: 'DOCUMENT' }, system);
    const edge = { fromId: me.id, toId: ts.id, relation: 'USES_TECHNOLOGY' as const, status: 'CONFIRMED' as const, origin: 'DOCUMENT' as const };
    await knowledge.upsertEdge(edge, system);
    await knowledge.upsertEdge(edge, system);
    expect(await prisma.knowledgeEdge.count({ where: { fromId: me.id, toId: ts.id } })).toBe(1);
    await expect(knowledge.upsertEdge({ ...edge, relation: 'LOVES' as never }, system)).rejects.toThrow(/desconocida/);
    await expect(knowledge.upsertEdge({ ...edge, toId: me.id }, system)).rejects.toThrow(/propio nodo/);
  });
});
