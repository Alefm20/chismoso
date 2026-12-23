import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
// GET /summary: indicadores con periodo anterior, pendientes, actividad y
// estado del sistema para el Resumen del dashboard.
describe('Summary (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const get = (qs = '') =>
    request(app.getHttpServer())
      .get(`/summary${qs}`)
      .set('x-client-key', webKey());
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

  async function cleanup() {
    // La auditoría es append-only y otros e2e dejan eventos: aquí se parte de cero.
    await prisma.auditEvent.deleteMany();
    await prisma.followUpAction.deleteMany();
    await prisma.application.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.mailMessage.deleteMany();
    await prisma.mailContact.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.opportunityAssessment.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.companyTarget.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('returns zeros and an empty setup on a blank database', async () => {
    const res = await get().expect(200);
    expect(res.body.period).toBe(7);
    expect(res.body.kpis.emailsSent).toEqual({ value: 0, previous: 0 });
    expect(res.body.kpis.activeApplications).toEqual({
      value: 0,
      previous: null,
    });
    expect(res.body.attention).toEqual([]);
    expect(res.body.activity).toEqual([]);
    expect(res.body.setup).toMatchObject({
      hasOpportunities: false,
      hasCompanies: false,
      hasApplications: false,
    });
  });

  describe('with data', () => {
    beforeAll(async () => {
      const company = await prisma.company.create({
        data: { name: 'Umbrella Summary', domain: 'umbrella-summary.example' },
      });
      const channel = await prisma.contactChannel.create({
        data: {
          companyId: company.id,
          type: 'EMAIL',
          value: 'jobs@umbrella-summary.example',
        },
      });
      const source = await prisma.jobSource.create({
        data: {
          name: 'Fuente Summary',
          path: 'PORTAL',
          access: 'API',
          lastError: 'boom',
        },
      });
      const base = {
        companyId: company.id,
        sourceId: source.id,
        description: 'x',
      };
      const opportunity = await prisma.jobOpportunity.create({
        data: {
          ...base,
          title: 'Backend Dev',
          originalUrl: 'https://umbrella-summary.example/1',
          detectedAt: new Date(),
        },
      });
      await prisma.jobOpportunity.create({
        data: {
          ...base,
          title: 'Antigua',
          originalUrl: 'https://umbrella-summary.example/2',
          detectedAt: daysAgo(10),
        },
      });
      const draft = await prisma.outreachDraft.create({
        data: {
          targetType: 'JOB_OPPORTUNITY',
          jobOpportunityId: opportunity.id,
          recipientChannelId: channel.id,
          subject: 'Hola',
          body: 'Cuerpo',
          contentHash: 'hash-summary',
          status: 'PENDING_APPROVAL',
        },
      });
      await prisma.communicationEvent.createMany({
        data: [
          { draftId: draft.id, type: 'SENT', occurredAt: new Date() },
          { draftId: draft.id, type: 'SENT', occurredAt: daysAgo(10) },
          { draftId: draft.id, type: 'REPLY_RECEIVED', occurredAt: new Date() },
        ],
      });
      const application = await prisma.application.create({
        data: {
          targetType: 'JOB_OPPORTUNITY',
          jobOpportunityId: opportunity.id,
          stage: 'IN_PROCESS',
        },
      });
      await prisma.followUpAction.create({
        data: { applicationId: application.id, dueDate: daysAgo(1) },
      });
      await prisma.mailContact.create({
        data: { email: 'jobs@umbrella-summary.example', unreadCount: 3 },
      });
      await prisma.auditEvent.createMany({
        data: [
          {
            actorType: 'PERSON',
            actorId: 'web',
            action: 'application.stage_changed',
            entityType: 'Application',
            entityId: application.id,
            after: { stage: 'INTERVIEW' },
          },
          {
            actorType: 'SYSTEM',
            action: 'knowledge.node.created',
            entityType: 'KnowledgeNode',
            entityId: 'n1',
          },
        ],
      });
    });

    it('compares the period with the previous one', async () => {
      const { kpis } = (await get().expect(200)).body;
      expect(kpis.emailsSent).toEqual({ value: 1, previous: 1 });
      expect(kpis.repliesReceived).toEqual({ value: 1, previous: 0 });
      expect(kpis.newOpportunities).toEqual({ value: 1, previous: 1 });
      expect(kpis.activeApplications.value).toBe(1);

      const wide = (await get('?period=30').expect(200)).body;
      expect(wide.period).toBe(30);
      expect(wide.kpis.emailsSent.value).toBe(2);
    });

    it('lists only what needs attention, with counts', async () => {
      const { attention } = (await get().expect(200)).body;
      const byKey = Object.fromEntries(
        attention.map((a: { key: string; count: number }) => [a.key, a.count]),
      );
      expect(byKey).toMatchObject({
        pending_drafts: 1,
        unread_replies: 3,
        due_follow_ups: 1,
        failing_sources: 1,
      });
      expect(byKey.mail_disconnected).toBeUndefined();
    });

    it('returns recent activity with readable subjects and hides internal actions', async () => {
      const { activity } = (await get().expect(200)).body;
      expect(activity).toHaveLength(1);
      expect(activity[0]).toMatchObject({
        action: 'application.stage_changed',
        actorType: 'PERSON',
        entityType: 'Application',
        subject: 'Backend Dev · Umbrella Summary',
        detail: 'INTERVIEW',
      });
      expect(activity[0].after).toBeUndefined();
    });

    it('reports system health and setup progress', async () => {
      const { health, setup } = (await get().expect(200)).body;
      expect(health).toMatchObject({
        sourcesEnabled: 1,
        sourcesFailing: 1,
        mailAccount: null,
      });
      expect(setup).toMatchObject({
        hasOpportunities: true,
        hasApplications: true,
        hasMailAccount: false,
      });
    });
  });

  it('rejects an unsupported period', async () => {
    await get('?period=5').expect(400);
  });
});
