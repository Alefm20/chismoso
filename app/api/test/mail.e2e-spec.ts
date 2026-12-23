import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { GmailMailSender } from '../src/modules/communications/gmail-mail-sender.js';
import { MAIL_SENDER } from '../src/modules/communications/mail-sender.js';
import { MailAuthService } from '../src/modules/mail-auth/mail-auth.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028). Sin llamadas a Google: se usa el
// GmailMailSender real con una cuenta EXPIRED, que falla antes de tocar la red.
describe('Mail (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
    process.env.GOOGLE_REDIRECT_URI =
      'http://127.0.0.1:4000/mail/oauth/callback';
    process.env.MAIL_TOKEN_ENC_KEY = Buffer.alloc(32, 7).toString('base64');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useFactory({
        factory: (p: PrismaService, m: MailAuthService) =>
          new GmailMailSender(p, m),
        inject: [PrismaService, MailAuthService],
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.mailAccount.deleteMany();
  });

  afterAll(async () => {
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await prisma.mailAccount.deleteMany();
    await app.close();
    process.env = savedEnv;
  });

  it('reports no connected account', async () => {
    const res = await request(app.getHttpServer())
      .get('/mail/status')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body).toMatchObject({
      connected: false,
      email: null,
      expired: false,
      configured: true,
    });
  });

  it('requires X-Client-Key on start and status, and forbids the plugin from connecting', async () => {
    await request(app.getHttpServer()).get('/mail/status').expect(401);
    await request(app.getHttpServer()).get('/mail/oauth/start').expect(401);
    await request(app.getHttpServer())
      .get('/mail/oauth/start')
      .set('x-client-key', pluginKey())
      .expect(403);
  });

  it('returns the Google consent url (JSON) with offline access and both Gmail scopes', async () => {
    const res = await request(app.getHttpServer())
      .get('/mail/oauth/start')
      .set('x-client-key', webKey())
      .expect(200);
    const url = new URL(res.body.url as string);
    expect(url.hostname).toBe('accounts.google.com');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('scope')).toContain(
      'https://www.googleapis.com/auth/gmail.send',
    );
    expect(url.searchParams.get('scope')).toContain(
      'https://www.googleapis.com/auth/gmail.readonly',
    );
    expect(url.searchParams.get('state')).toBeTruthy();
  });

  it('rejects a callback with an unknown state (anti-CSRF), even without client key', async () => {
    await request(app.getHttpServer())
      .get('/mail/oauth/callback?code=abc&state=forged')
      .expect(400);
  });

  it('records ERROR (not an opaque 500) when sending with an EXPIRED account', async () => {
    await prisma.mailAccount.create({
      data: {
        email: 'me@gmail.com',
        encryptedRefreshToken: 'v1.x.y.z',
        status: 'EXPIRED',
      },
    });
    const status = await request(app.getHttpServer())
      .get('/mail/status')
      .set('x-client-key', webKey())
      .expect(200);
    expect(status.body).toMatchObject({
      connected: false,
      email: 'me@gmail.com',
      status: 'EXPIRED',
      expired: true,
    });

    const company = await request(app.getHttpServer())
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Initech Mail', domain: 'initech-mail.example' })
      .expect(201);
    const channel = await request(app.getHttpServer())
      .post(`/companies/${company.body.id}/contacts`)
      .set('x-client-key', webKey())
      .send({ type: 'EMAIL', value: 'hiring@initech-mail.example' })
      .expect(201);
    const source = await request(app.getHttpServer())
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'RemoteOK Mail', path: 'PORTAL', access: 'API' })
      .expect(201);
    const opportunity = await request(app.getHttpServer())
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId: source.body.id,
        company: { name: 'Initech Mail', domain: 'initech-mail.example' },
        title: 'Backend Engineer',
        originalUrl: 'https://initech-mail.example/jobs/1',
      })
      .expect(201);
    const draft = await request(app.getHttpServer())
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({
        targetType: 'JOB_OPPORTUNITY',
        jobOpportunityId: opportunity.body.id,
        recipientChannelId: channel.body.id,
        subject: 'Interés',
        body: 'Hola.',
      })
      .expect(201);

    // Sin aprobación sigue rechazado (RULE-011), aunque el sender sea Gmail.
    await request(app.getHttpServer())
      .post(`/communications/send/${draft.body.id}`)
      .set('x-client-key', webKey())
      .expect(403);

    await request(app.getHttpServer())
      .post('/approvals')
      .set('x-client-key', webKey())
      .send({ draftId: draft.body.id, channel: 'DASHBOARD' })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post(`/communications/send/${draft.body.id}`)
      .set('x-client-key', webKey())
      .expect(409);
    expect(res.body.code).toBe('ACCOUNT_EXPIRED');

    const events = await prisma.communicationEvent.findMany({
      where: { draftId: draft.body.id },
      orderBy: { occurredAt: 'asc' },
    });
    // AC12: la guardia bloquea antes de gastar la aprobación y de llamar a
    // Gmail; el bloqueo queda como SEND_ATTEMPT rechazado y auditado.
    expect(events.map((e) => e.type)).toEqual(['SEND_ATTEMPT', 'SEND_ATTEMPT']);
    expect(events[1].detail).toMatchObject({
      rejected: true,
      reason: 'mail_account_not_connected',
    });
    const audit = await prisma.auditEvent.findFirst({
      where: { entityId: draft.body.id, action: 'communication.send_rejected' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(audit?.after).toMatchObject({
      reason: 'mail_account_not_connected',
      code: 'ACCOUNT_EXPIRED',
    });
    // La aprobación sigue disponible tras el bloqueo.
    const approval = await prisma.outreachApproval.findFirst({
      where: { draftId: draft.body.id },
    });
    expect(approval?.usedAt).toBeNull();
  });
});
