import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Communications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;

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
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await app.close();
  });

  let companyId: string;
  let channelId: string;
  let opportunityId: string;

  it('sets up a company, contact channel and opportunity to write to', async () => {
    const company = await request(app.getHttpServer())
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Initech Comms', domain: 'initech-comms.example' })
      .expect(201);
    companyId = company.body.id;

    const channel = await request(app.getHttpServer())
      .post(`/companies/${companyId}/contacts`)
      .set('x-client-key', webKey())
      .send({ type: 'EMAIL', value: 'hiring@initech-comms.example', role: 'Hiring manager' })
      .expect(201);
    channelId = channel.body.id;

    const source = await request(app.getHttpServer())
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'RemoteOK Comms', path: 'PORTAL', access: 'API' })
      .expect(201);

    const opportunity = await request(app.getHttpServer())
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId: source.body.id,
        company: { name: 'Initech Comms', domain: 'initech-comms.example' },
        title: 'Backend Engineer',
        originalUrl: 'https://initech-comms.example/jobs/1',
      })
      .expect(201);
    opportunityId = opportunity.body.id;
  });

  let draftId: string;

  it('creates a draft', async () => {
    const res = await request(app.getHttpServer())
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({
        targetType: 'JOB_OPPORTUNITY',
        jobOpportunityId: opportunityId,
        recipientChannelId: channelId,
        subject: 'Interés en la vacante de Backend Engineer',
        body: 'Hola, vengo a prospectar.',
      })
      .expect(201);
    draftId = res.body.id;
    expect(res.body.version).toBe(1);
    expect(res.body.status).toBe('DRAFT');
  });

  it('rejects sending without any approval (RULE-011)', async () => {
    await request(app.getHttpServer())
      .post(`/communications/send/${draftId}`)
      .set('x-client-key', webKey())
      .expect(403);

    const events = await request(app.getHttpServer())
      .get(`/communications/${draftId}/events`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(events.body).toHaveLength(1);
    expect(events.body[0].type).toBe('SEND_ATTEMPT');
    expect(events.body[0].detail.rejected).toBe(true);
  });

  it('rejects an approval requested by the plugin (RULE-001: only a person approves)', async () => {
    await request(app.getHttpServer())
      .post('/approvals')
      .set('x-client-key', pluginKey())
      .send({ draftId, channel: 'DASHBOARD' })
      .expect(400);
  });

  it('approves the draft from the dashboard', async () => {
    await request(app.getHttpServer())
      .post('/approvals')
      .set('x-client-key', webKey())
      .send({ draftId, channel: 'DASHBOARD' })
      .expect(201);

    const draft = await request(app.getHttpServer())
      .get(`/drafts/${draftId}`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(draft.body.status).toBe('APPROVED');
  });

  it('invalidates the approval when the draft is revised (RULE-002)', async () => {
    const revised = await request(app.getHttpServer())
      .patch(`/drafts/${draftId}/revise`)
      .set('x-client-key', webKey())
      .send({ body: 'Hola, cuerpo editado tras aprobar.' })
      .expect(200);
    expect(revised.body.version).toBe(2);
    const newDraftId = revised.body.id;

    // La Approval original ya no sirve para la nueva versión del contenido.
    await request(app.getHttpServer())
      .post(`/communications/send/${newDraftId}`)
      .set('x-client-key', webKey())
      .expect(403);

    draftId = newDraftId;
  });

  it('sends after a fresh approval and marks it single-use', async () => {
    await request(app.getHttpServer())
      .post('/approvals')
      .set('x-client-key', webKey())
      .send({ draftId, channel: 'DASHBOARD' })
      .expect(201);

    const sent = await request(app.getHttpServer())
      .post(`/communications/send/${draftId}`)
      .set('x-client-key', webKey())
      .expect(201);
    expect(sent.body.type).toBe('SENT');
    expect(typeof sent.body.providerMessageId).toBe('string');

    // Un segundo intento con la misma approval (ya usada) debe rechazarse.
    await request(app.getHttpServer())
      .post(`/communications/send/${draftId}`)
      .set('x-client-key', webKey())
      .expect(403);
  });

  it('overview: el plugin ve el correo enviado con delivery SENT, sin cuerpo, y filtra por entrega', async () => {
    const res = await request(app.getHttpServer())
      .get('/communications/overview')
      .set('x-client-key', pluginKey())
      .expect(200);
    const item = res.body.items.find((i: { draftId: string }) => i.draftId === draftId);
    expect(item).toMatchObject({ delivery: 'SENT', kind: 'application', deliveryAt: expect.any(String) });
    expect(item).not.toHaveProperty('body');
    // Ni las versiones sustituidas ni los descartados aparecen.
    expect(res.body.items.every((i: { draftStatus: string }) => !['SUPERSEDED', 'REJECTED'].includes(i.draftStatus))).toBe(true);

    const notSent = await request(app.getHttpServer())
      .get('/communications/overview?delivery=NOT_SENT')
      .set('x-client-key', pluginKey())
      .expect(200);
    expect(notSent.body.items.some((i: { draftId: string }) => i.draftId === draftId)).toBe(false);

    await request(app.getHttpServer())
      .get('/communications/overview?delivery=HACKED')
      .set('x-client-key', pluginKey())
      .expect(400);
  });

  it('paquete correo: el plugin propone descartar un borrador; al confirmar la persona queda REJECTED y sale del overview', async () => {
    const created = await request(app.getHttpServer())
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channelId, subject: 'Borrador a descartar', body: 'Texto' })
      .expect(201);
    const discardId = created.body.id as string;

    const proposal = await request(app.getHttpServer())
      .post('/assistant/proposals')
      .set('x-client-key', pluginKey())
      .send({ tool: 'discard_email_draft', params: { draftId: discardId } })
      .expect(201);
    expect(proposal.body).toMatchObject({ status: 'PENDING', risk: 'destructive' });
    expect(proposal.body.summary).toContain('Borrador a descartar');
    // Proponer no toca el borrador.
    expect((await prisma.outreachDraft.findUniqueOrThrow({ where: { id: discardId } })).status).toBe('DRAFT');

    // El agente no puede confirmar su propia propuesta.
    await request(app.getHttpServer()).post(`/assistant/proposals/${proposal.body.id}/confirm`).set('x-client-key', pluginKey()).expect(403);

    const confirmed = await request(app.getHttpServer())
      .post(`/assistant/proposals/${proposal.body.id}/confirm`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(confirmed.body.status).toBe('CONFIRMED');
    expect((await prisma.outreachDraft.findUniqueOrThrow({ where: { id: discardId } })).status).toBe('REJECTED');

    const overview = await request(app.getHttpServer()).get('/communications/overview').set('x-client-key', pluginKey()).expect(200);
    expect(overview.body.items.some((i: { draftId: string }) => i.draftId === discardId)).toBe(false);

    // Un descartado no se «resucita» editándolo (ni desde la web ni desde el plugin).
    for (const key of [webKey(), pluginKey()]) {
      await request(app.getHttpServer()).patch(`/drafts/${discardId}/revise`).set('x-client-key', key).send({ body: 'Otra vez' }).expect(400);
    }
    expect(await prisma.outreachDraft.count({ where: { previousVersionId: discardId } })).toBe(0);

    // Un correo ya enviado no se puede ni proponer descartar.
    await request(app.getHttpServer())
      .post('/assistant/proposals')
      .set('x-client-key', pluginKey())
      .send({ tool: 'discard_email_draft', params: { draftId } })
      .expect(409);
  });

  it('un borrador en la cola (o de resultado desconocido) no se edita: 409 hasta que la persona lo cancele', async () => {
    const created = await request(app.getHttpServer())
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channelId, subject: 'En cola', body: 'Texto' })
      .expect(201);
    const queuedId = created.body.id as string;
    const row = await prisma.queuedSend.create({
      data: { draftId: queuedId, approvalId: '00000000-0000-4000-8000-00000000a001', status: 'QUEUED', notBefore: new Date(Date.now() + 3_600_000), reason: 'rate_limited_daily' },
    });
    for (const status of ['QUEUED', 'UNKNOWN_OUTCOME'] as const) {
      await prisma.queuedSend.update({ where: { id: row.id }, data: { status } });
      const res = await request(app.getHttpServer()).patch(`/drafts/${queuedId}/revise`).set('x-client-key', webKey()).send({ body: 'Cambio' }).expect(409);
      expect(JSON.stringify(res.body)).toMatch(/queue/i);
    }
    // Cancelada la fila, ya se puede editar.
    await prisma.queuedSend.update({ where: { id: row.id }, data: { status: 'CANCELLED' } });
    await request(app.getHttpServer()).patch(`/drafts/${queuedId}/revise`).set('x-client-key', webKey()).send({ body: 'Cambio' }).expect(200);
  });

  it('records a reply event reported from outside', async () => {
    const res = await request(app.getHttpServer())
      .post(`/communications/${draftId}/events`)
      .set('x-client-key', webKey())
      .send({ type: 'REPLY_RECEIVED', detail: { excerpt: 'Gracias por escribir' } })
      .expect(201);
    expect(res.body.type).toBe('REPLY_RECEIVED');

    const events = await request(app.getHttpServer())
      .get(`/communications/${draftId}/events`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(events.body.map((e: { type: string }) => e.type)).toContain('REPLY_RECEIVED');
  });

  it('rejects a draft and audits it', async () => {
    const draft = await request(app.getHttpServer())
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({
        targetType: 'JOB_OPPORTUNITY',
        jobOpportunityId: opportunityId,
        recipientChannelId: channelId,
        subject: 'Otro borrador',
        body: 'Cuerpo de otro borrador.',
      })
      .expect(201);

    const approval = await request(app.getHttpServer())
      .post('/approvals')
      .set('x-client-key', webKey())
      .send({ draftId: draft.body.id, channel: 'DASHBOARD' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/approvals/${approval.body.id}/reject`)
      .set('x-client-key', webKey())
      .expect(200);

    const refreshed = await request(app.getHttpServer())
      .get(`/drafts/${draft.body.id}`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(refreshed.body.status).toBe('REJECTED');

    await request(app.getHttpServer())
      .post(`/communications/send/${draft.body.id}`)
      .set('x-client-key', webKey())
      .expect(403);
  });
});
