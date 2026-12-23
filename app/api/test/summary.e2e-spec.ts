import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { planData } from './helpers/plan-data.js';
import { ownerSession } from './helpers/owner-session.js';
import { purgeAudit } from './helpers/purge-audit.js';

// Integración contra Postgres real (DEC-028).
// GET /summary: pendientes, actividad reciente y estado de planes y tareas.
describe('Summary (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let session: Awaited<ReturnType<typeof ownerSession>>;
  const get = (qs = '') =>
    session
      .http(app)
      .get(`/summary${qs}`)
      .set('x-client-key', process.env.WEB_CLIENT_KEY as string);
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  async function cleanup() {
    // La auditoría es append-only y otros e2e dejan eventos: aquí se parte de cero.
    await purgeAudit(prisma);
    await prisma.actionProposal.deleteMany();
    await prisma.agentPlan.deleteMany();
    await prisma.agentRun.deleteMany();
    await prisma.backgroundTask.deleteMany();
    await prisma.notification.deleteMany();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    session = await ownerSession();
    prisma = await createOwnerPrisma();
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await prisma.$disconnect();
    await session.cleanup();
  });

  it('con la base vacía no hay nada pendiente', async () => {
    const res = await get().expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['activity', 'attention', 'channels', 'generatedAt', 'health', 'period', 'priceChanges']);
    expect(res.body).toMatchObject({ period: 7, attention: [], activity: [], health: { tasksRunning: 0, tasksFailed: 0, plansRunning: 0 } });
  });

  describe('con datos', () => {
    let planId: string;
    beforeAll(async () => {
      planId = (await prisma.agentPlan.create({ data: { ...planData({ title: 'Estudiar neveras' }), userId: session.user.id } })).id;
      await prisma.agentPlan.create({ data: { ...planData({ expiresAt: daysAgo(1) }), userId: session.user.id } }); // caducado: no cuenta
      await prisma.agentPlan.create({ data: { ...planData({ status: 'NEEDS_ATTENTION' }), userId: session.user.id } });
      await prisma.agentPlan.create({ data: { ...planData({ status: 'RUNNING' }), userId: session.user.id } });
      const proposal = { userId: session.user.id, tool: 'cancel_plan', params: {}, summary: 'Cancelar', risk: 'write', hash: 'h' };
      await prisma.actionProposal.createMany({
        data: [
          { ...proposal, expiresAt: new Date(Date.now() + 3_600_000) },
          { ...proposal, expiresAt: daysAgo(1) }, // caducada: no cuenta
        ],
      });
      await prisma.backgroundTask.createMany({
        data: [
          { type: 'agent_run', idempotencyKey: 'sum-1', executor: 'CLAUDE_CODE', status: 'FAILED' },
          { type: 'agent_run', idempotencyKey: 'sum-2', executor: 'CLAUDE_CODE', status: 'RUNNING' },
        ],
      });
      await prisma.notification.create({ data: { kind: 'RUN_FAILED', title: 'Aviso', body: 'x' } });
      const event = { actorType: 'PERSON' as const, actorId: 'web', entityType: 'AgentPlan', entityId: planId };
      await prisma.auditEvent.createMany({
        data: [
          { ...event, action: 'agent_plan.approved', after: { status: 'APPROVED', secreto: 'x' } },
          { ...event, action: 'agent_plan.proposed', occurredAt: daysAgo(10) },
          { ...event, action: 'knowledge.node.created', entityType: 'KnowledgeNode', entityId: 'n1' },
        ],
      });
    });

    it('lista solo lo que necesita atención, con su número', async () => {
      const { attention } = (await get().expect(200)).body;
      expect(attention).toEqual([
        { key: 'pending_plans', count: 1, severity: 'warning' },
        { key: 'plans_attention', count: 1, severity: 'warning' },
        { key: 'pending_proposals', count: 1, severity: 'warning' },
        { key: 'failed_tasks', count: 1, severity: 'error' },
        { key: 'unread_notifications', count: 1, severity: 'info' },
      ]);
    });

    it('la actividad del periodo lleva nombre legible y oculta lo interno', async () => {
      const { activity } = (await get().expect(200)).body;
      expect(activity).toHaveLength(1);
      expect(activity[0]).toMatchObject({ action: 'agent_plan.approved', actorType: 'PERSON', entityType: 'AgentPlan', subject: 'Estudiar neveras', detail: 'APPROVED' });
      expect(JSON.stringify(activity)).not.toContain('secreto');
      const wide = (await get('?period=30').expect(200)).body;
      expect(wide.activity.map((a: { action: string }) => a.action)).toEqual(['agent_plan.approved', 'agent_plan.proposed']);
    });

    it('informa de tareas y planes en marcha', async () => {
      expect((await get().expect(200)).body.health).toEqual({ tasksRunning: 1, tasksFailed: 1, plansRunning: 1 });
    });
  });

  it('rechaza un periodo no admitido', async () => {
    await get('?period=5').expect(400);
  });
});
