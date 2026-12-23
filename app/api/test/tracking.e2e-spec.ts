import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Tracking (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.followUpAction.deleteMany();
    await prisma.application.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await app.close();
  });

  let opportunityId: string;
  let channelId: string;

  it('sets up a company, contact channel and opportunity to track', async () => {
    const company = await request(app.getHttpServer())
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Umbrella Tracking', domain: 'umbrella-tracking.example' })
      .expect(201);

    const channel = await request(app.getHttpServer())
      .post(`/companies/${company.body.id}/contacts`)
      .set('x-client-key', webKey())
      .send({ type: 'EMAIL', value: 'hiring@umbrella-tracking.example' })
      .expect(201);
    channelId = channel.body.id;

    const source = await request(app.getHttpServer())
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'RemoteOK Tracking', path: 'PORTAL', access: 'API' })
      .expect(201);

    const opportunity = await request(app.getHttpServer())
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId: source.body.id,
        company: { name: 'Umbrella Tracking', domain: 'umbrella-tracking.example' },
        title: 'Platform Engineer',
        originalUrl: 'https://umbrella-tracking.example/jobs/1',
      })
      .expect(201);
    opportunityId = opportunity.body.id;
  });

  let applicationId: string;

  it('creates an application in PREPARING', async () => {
    const res = await request(app.getHttpServer())
      .post('/applications')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId })
      .expect(201);
    applicationId = res.body.id;
    expect(res.body.stage).toBe('PREPARING');
  });

  it('advances the application to SENT automatically when a real communication is sent (REQ-017)', async () => {
    const draft = await request(app.getHttpServer())
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({
        targetType: 'JOB_OPPORTUNITY',
        jobOpportunityId: opportunityId,
        recipientChannelId: channelId,
        subject: 'Interés en Platform Engineer',
        body: 'Hola, me interesa la vacante.',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/approvals')
      .set('x-client-key', webKey())
      .send({ draftId: draft.body.id, channel: 'DASHBOARD' })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/communications/send/${draft.body.id}`)
      .set('x-client-key', webKey())
      .expect(201);

    const application = await request(app.getHttpServer())
      .get(`/applications/${applicationId}`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(application.body.stage).toBe('SENT');

    const history = await request(app.getHttpServer())
      .get(`/applications/${applicationId}/history`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(history.body.map((e: { type: string }) => e.type)).toContain('SENT');
  });

  it('moves the application through manual stages, audited', async () => {
    const interview = await request(app.getHttpServer())
      .patch(`/applications/${applicationId}/stage`)
      .set('x-client-key', webKey())
      .send({ stage: 'INTERVIEW' })
      .expect(200);
    expect(interview.body.stage).toBe('INTERVIEW');

    const rejected = await request(app.getHttpServer())
      .patch(`/applications/${applicationId}/stage`)
      .set('x-client-key', webKey())
      .send({ stage: 'REJECTED' })
      .expect(200);
    expect(rejected.body.stage).toBe('REJECTED');
  });

  let followUpId: string;

  it('creates an overdue follow-up and finds it in /follow-ups/due', async () => {
    const res = await request(app.getHttpServer())
      .post(`/applications/${applicationId}/follow-ups`)
      .set('x-client-key', webKey())
      .send({ dueDate: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), note: 'Dar seguimiento' })
      .expect(201);
    followUpId = res.body.id;
    expect(res.body.status).toBe('PENDING');

    const due = await request(app.getHttpServer())
      .get('/follow-ups/due')
      .set('x-client-key', webKey())
      .expect(200);
    expect(due.body.map((f: { id: string }) => f.id)).toContain(followUpId);
  });

  it('marking a follow-up DONE removes it from /follow-ups/due', async () => {
    await request(app.getHttpServer())
      .patch(`/follow-ups/${followUpId}`)
      .set('x-client-key', webKey())
      .send({ status: 'DONE' })
      .expect(200);

    const due = await request(app.getHttpServer())
      .get('/follow-ups/due')
      .set('x-client-key', webKey())
      .expect(200);
    expect(due.body.map((f: { id: string }) => f.id)).not.toContain(followUpId);

    const forApplication = await request(app.getHttpServer())
      .get(`/applications/${applicationId}/follow-ups`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(forApplication.body).toHaveLength(1);
    expect(forApplication.body[0].status).toBe('DONE');
  });
});
