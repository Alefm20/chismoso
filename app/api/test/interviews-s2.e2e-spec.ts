import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAIL_SENDER, type MailSender } from '../src/modules/communications/mail-sender.js';
import { InterviewRemindersWorkerService } from '../src/modules/interviews/interview-reminders.worker.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// B5-S2 · AC5–AC9 contra Postgres real (DEC-028).
describe('Interviews S2 (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sendSpy = vi.fn(async (..._args: unknown[]) => ({ providerMessageId: 'spy' }));
  const sender: MailSender = { send: sendSpy as never };
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const DOMAIN = 'interviews-s2.example';
  let companyId: string;
  let oppId: string;
  let applicationId: string;
  let channelId: string;

  const cleanup = async () => {
    const apps = await prisma.application.findMany({ where: { jobOpportunity: { company: { domain: DOMAIN } } } });
    const ids = apps.map((a) => a.id);
    const interviews = await prisma.interview.findMany({ where: { applicationId: { in: ids } } });
    const drafts = await prisma.outreachDraft.findMany({ where: { jobOpportunity: { company: { domain: DOMAIN } } } });
    await prisma.notification.deleteMany({ where: { OR: [{ entityId: { in: interviews.map((i) => i.id) } }, { dedupeKey: { startsWith: 'interview-proposal:s2-' } }] } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: [...ids, ...interviews.map((i) => i.id), ...drafts.map((d) => d.id)] } } });
    await prisma.auditEvent.deleteMany({ where: { action: { startsWith: 'interview.proposal' }, entityType: 'InterviewProposal' } });
    await prisma.interviewProposal.deleteMany({ where: { gmailMessageId: { startsWith: 's2-' } } });
    await prisma.interview.deleteMany({ where: { applicationId: { in: ids } } });
    await prisma.mailMessage.deleteMany({ where: { gmailMessageId: { startsWith: 's2-' } } });
    await prisma.mailContact.deleteMany({ where: { email: `rrhh@${DOMAIN}` } });
    await prisma.outreachDraft.deleteMany({ where: { id: { in: drafts.map((d) => d.id) } } });
    await prisma.application.deleteMany({ where: { id: { in: ids } } });
    await prisma.jobOpportunity.deleteMany({ where: { company: { domain: DOMAIN } } });
    await prisma.jobSource.deleteMany({ where: { name: 'Interviews S2 Source' } });
    await prisma.contactChannel.deleteMany({ where: { company: { domain: DOMAIN } } });
    await prisma.company.deleteMany({ where: { domain: DOMAIN } });
  };

  const newApplication = async () => {
    const o = await prisma.jobOpportunity.create({
      data: { companyId, sourceId: (await prisma.jobSource.findFirstOrThrow({ where: { name: 'Interviews S2 Source' } })).id, title: 'Dev', originalUrl: `https://${DOMAIN}/j/${Math.random()}` },
    });
    return prisma.application.create({ data: { targetType: 'JOB_OPPORTUNITY', jobOpportunityId: o.id, stage: 'SENT' } });
  };
  const iv = (over: Record<string, unknown> = {}) => ({
    applicationId,
    startsAt: '2099-12-03T09:30:00Z',
    timeZone: 'Europe/Madrid',
    durationMin: 45,
    type: 'VIDEO',
    meetingUrl: 'https://meet.example.com/abc',
    ...over,
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MAIL_SENDER).useValue(sender).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
    companyId = (await prisma.company.create({ data: { name: 'Sigma S2', domain: DOMAIN, website: `https://${DOMAIN}` } })).id;
    await prisma.jobSource.create({ data: { name: 'Interviews S2 Source', path: 'PORTAL', access: 'API' } });
    channelId = (await prisma.contactChannel.create({ data: { companyId, type: 'EMAIL', value: `rrhh@${DOMAIN}`, personName: 'Marta' } })).id;
    applicationId = (await newApplication()).id;
    oppId = (await prisma.application.findUniqueOrThrow({ where: { id: applicationId } })).jobOpportunityId as string;
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('AC5: recordatorios a 24 h y 1 h una sola vez (con now inyectado), notificación INTERVIEW', async () => {
    // El worker solo vive en el proceso worker: se instancia con las dependencias reales.
    const worker = new InterviewRemindersWorkerService(prisma, app.get(NotificationsService));
    const start = new Date('2099-06-10T10:00:00Z');
    const created = await http().post('/interviews').set('x-client-key', web()).send(iv({ startsAt: start.toISOString() })).expect(201);
    const id = created.body.id as string;
    await prisma.interview.update({ where: { id }, data: { createdAt: new Date('2099-06-01T00:00:00Z') } });

    expect(await worker.processDue(new Date('2099-06-09T08:00:00Z'))).toBe(0);
    expect(await worker.processDue(new Date('2099-06-09T10:00:30Z'))).toBe(1);
    expect(await worker.processDue(new Date('2099-06-09T10:01:30Z'))).toBe(0);
    expect(await worker.processDue(new Date('2099-06-10T09:00:30Z'))).toBe(1);
    expect(await worker.processDue(new Date('2099-06-10T09:30:00Z'))).toBe(0);
    const notes = await prisma.notification.findMany({ where: { entityId: id, kind: 'INTERVIEW' } });
    expect(notes).toHaveLength(2);
    expect(notes[0].link).toBe(`/interviews/${id}`);
    const row = await prisma.interview.findUniqueOrThrow({ where: { id } });
    expect(row.reminder24hSentAt).not.toBeNull();
    expect(row.reminder1hSentAt).not.toBeNull();

    // Editada la hora, se recalculan.
    await http().patch(`/interviews/${id}`).set('x-client-key', web()).send({ startsAt: '2099-06-11T10:00:00Z' }).expect(200);
    expect(await worker.processDue(new Date('2099-06-10T10:00:30Z'))).toBe(1);

    // Cancelada: no recuerda.
    await http().post(`/interviews/${id}/cancel`).set('x-client-key', web()).expect(201);
    expect(await worker.processDue(new Date('2099-06-11T09:00:30Z'))).toBe(0);
  });

  it('AC5: si notify falla tras reclamar, se libera y se reintenta en el siguiente tick', async () => {
    const created = await http().post('/interviews').set('x-client-key', web()).send(iv({ startsAt: '2099-07-10T10:00:00Z' })).expect(201);
    const id = created.body.id as string;
    await prisma.interview.update({ where: { id }, data: { createdAt: new Date('2099-07-01T00:00:00Z') } });
    const real = app.get(NotificationsService);
    const failing = { notify: async () => null } as unknown as NotificationsService;
    const now = new Date('2099-07-09T10:00:30Z');
    expect(await new InterviewRemindersWorkerService(prisma, failing).processDue(now)).toBe(0);
    expect((await prisma.interview.findUniqueOrThrow({ where: { id } })).reminder24hSentAt).toBeNull();
    expect(await new InterviewRemindersWorkerService(prisma, real).processDue(new Date('2099-07-09T10:01:30Z'))).toBe(1);
    expect(await prisma.notification.count({ where: { entityId: id, kind: 'INTERVIEW' } })).toBe(1);
  });

  let proposalId: string;
  it('AC6: listar, confirmar (crea la entrevista con AC2) y descartar propuestas; auditado', async () => {
    const mk = (n: string) =>
      prisma.interviewProposal.create({
        data: { gmailMessageId: `s2-${n}`, companyId, suggestedApplicationId: applicationId, startsAt: new Date('2099-12-15T09:30:00Z'), timeZone: 'Europe/Madrid', type: 'VIDEO', subject: 'Entrevista' },
      });
    const p1 = await mk('1');
    const p2 = await mk('2');
    proposalId = p1.id;
    await http().get('/interviews/proposals').expect(401);
    const list = await http().get('/interviews/proposals?status=PENDING').set('x-client-key', web()).expect(200);
    expect(list.body.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([p1.id, p2.id]));
    await http().get('/interviews/proposals?status=NOPE').set('x-client-key', web()).expect(400);

    // applicationId obligatorio.
    const { applicationId: _omit, ...noApp } = iv();
    await http().post(`/interviews/proposals/${p1.id}/confirm`).set('x-client-key', web()).send(noApp).expect(400);

    const app2 = await newApplication();
    const confirmed = await http().post(`/interviews/proposals/${p1.id}/confirm`).set('x-client-key', web()).send(iv({ applicationId: app2.id, startsAt: '2099-12-16T10:00:00Z', round: 'RRHH' })).expect(201);
    expect(confirmed.body).toMatchObject({ round: 'RRHH', status: 'SCHEDULED' });
    expect((await prisma.application.findUniqueOrThrow({ where: { id: app2.id } })).stage).toBe('INTERVIEW');
    expect(await prisma.interviewProposal.findUniqueOrThrow({ where: { id: p1.id } })).toMatchObject({ status: 'CONFIRMED', interviewId: confirmed.body.id });
    await http().post(`/interviews/proposals/${p1.id}/confirm`).set('x-client-key', web()).send(iv({ applicationId: app2.id })).expect(409);
    await http().post(`/interviews/proposals/${p1.id}/discard`).set('x-client-key', web()).expect(409);

    await http().post(`/interviews/proposals/${p2.id}/discard`).set('x-client-key', web()).expect(201);
    expect((await prisma.interviewProposal.findUniqueOrThrow({ where: { id: p2.id } })).status).toBe('DISCARDED');
    const actions = (await prisma.auditEvent.findMany({ where: { entityId: { in: [p1.id, p2.id] } } })).map((e) => e.action).sort((a, b) => a.localeCompare(b));
    expect(actions).toEqual(['interview.proposal_confirmed', 'interview.proposal_discarded']);
    await http().post(`/interviews/proposals/${'00000000-0000-4000-8000-000000000000'}/discard`).set('x-client-key', web()).expect(404);
  });

  it('AC6: candidatura de otra empresa → 400 salvo allowOtherCompany; audita sugerida vs elegida', async () => {
    const other = await prisma.company.create({ data: { name: 'Otra S2b', domain: 'otra-s2b.example' } });
    const src = await prisma.jobSource.findFirstOrThrow({ where: { name: 'Interviews S2 Source' } });
    const o = await prisma.jobOpportunity.create({ data: { companyId: other.id, sourceId: src.id, title: 'X', originalUrl: 'https://otra-s2b.example/1' } });
    const foreignApp = await prisma.application.create({ data: { targetType: 'JOB_OPPORTUNITY', jobOpportunityId: o.id, stage: 'SENT' } });
    const p = await prisma.interviewProposal.create({ data: { gmailMessageId: 's2-other', companyId, suggestedApplicationId: applicationId } });
    try {
      await http().post(`/interviews/proposals/${p.id}/confirm`).set('x-client-key', web()).send(iv({ applicationId: foreignApp.id })).expect(400);
      expect((await prisma.interviewProposal.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PENDING');
      await http().post(`/interviews/proposals/${p.id}/confirm`).set('x-client-key', web()).send(iv({ applicationId: foreignApp.id, allowOtherCompany: true })).expect(201);
      const ev = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: p.id, action: 'interview.proposal_confirmed' } });
      expect(ev.after).toMatchObject({ suggestedApplicationId: applicationId, applicationId: foreignApp.id });
    } finally {
      const ivs = await prisma.interview.findMany({ where: { applicationId: foreignApp.id } });
      await prisma.interviewProposal.deleteMany({ where: { id: p.id } });
      await prisma.auditEvent.deleteMany({ where: { entityId: { in: [foreignApp.id, ...ivs.map((i) => i.id)] } } });
      await prisma.interview.deleteMany({ where: { applicationId: foreignApp.id } });
      await prisma.application.delete({ where: { id: foreignApp.id } });
      await prisma.jobOpportunity.delete({ where: { id: o.id } });
      await prisma.company.delete({ where: { id: other.id } });
    }
  });

  it('AC8: entrevista nacida de propuesta sin borradores → borrador al canal del hilo (existente)', async () => {
    const contact = (await prisma.mailContact.findUnique({ where: { email: `rrhh@${DOMAIN}` } })) ??
      (await prisma.mailContact.create({ data: { email: `rrhh@${DOMAIN}`, companyId } }));
    await prisma.mailMessage.upsert({
      where: { gmailMessageId: 's2-thread' },
      update: {},
      create: { contactId: contact.id, direction: 'INBOUND', gmailMessageId: 's2-thread', gmailThreadId: 't2', fromAddress: `RRHH@${DOMAIN}`, toAddresses: ['me@x.test'], subject: 'Entrevista', snippet: 's', bodyText: 'b', sentAt: new Date('2026-11-02T10:00:00Z') },
    });
    const a = await newApplication();
    const p = await prisma.interviewProposal.create({ data: { gmailMessageId: 's2-thread', companyId, suggestedApplicationId: a.id } });
    const conf = await http().post(`/interviews/proposals/${p.id}/confirm`).set('x-client-key', web()).send(iv({ applicationId: a.id, startsAt: '2099-12-23T10:00:00Z' })).expect(201);
    await http().post(`/interviews/${conf.body.id}/done`).set('x-client-key', web()).expect(201);
    const before = await prisma.contactChannel.count({ where: { companyId } });
    const draft = await http().post(`/interviews/${conf.body.id}/thank-you`).set('x-client-key', web()).send({}).expect(201);
    expect(draft.body.recipientChannelId).toBe(channelId);
    expect(await prisma.contactChannel.count({ where: { companyId } })).toBe(before);
  });

  it('AC6: confirmaciones en paralelo crean una sola entrevista', async () => {
    const p = await prisma.interviewProposal.create({ data: { gmailMessageId: 's2-par', companyId } });
    const target = await newApplication();
    const res = await Promise.all([1, 2, 3].map(() => http().post(`/interviews/proposals/${p.id}/confirm`).set('x-client-key', web()).send(iv({ applicationId: target.id }))));
    expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409, 409]);
    expect(await prisma.interview.count({ where: { applicationId: target.id } })).toBe(1);
  });

  it('AC7: ficha con procedencia, solo datos guardados', async () => {
    const contact = await prisma.mailContact.upsert({ where: { email: `rrhh@${DOMAIN}` }, update: {}, create: { email: `rrhh@${DOMAIN}`, companyId, contactChannelId: channelId } });
    await prisma.mailMessage.create({
      data: { contactId: contact.id, direction: 'INBOUND', gmailMessageId: 's2-m1', gmailThreadId: 't', fromAddress: contact.email, toAddresses: ['me@x.test'], subject: 'Hola equipo', snippet: 's', bodyText: 'CUERPO-SECRETO', sentAt: new Date('2026-11-01T10:00:00Z') },
    });
    const created = await http().post('/interviews').set('x-client-key', web()).send(iv({ startsAt: '2099-12-20T10:00:00Z', notes: 'mis notas' })).expect(201);
    const res = await http().get(`/interviews/${created.body.id}/prep`).set('x-client-key', web()).expect(200);
    expect(res.body.company).toMatchObject({ source: expect.any(String), data: { name: 'Sigma S2' } });
    expect(res.body.job.data.title).toBe('Dev');
    expect(res.body.application.data.stage).toBe('INTERVIEW');
    expect(res.body.mailThread.data).toContainEqual({ subject: 'Hola equipo', sentAt: '2026-11-01T10:00:00.000Z', direction: 'INBOUND' });
    expect(JSON.stringify(res.body)).not.toContain('CUERPO-SECRETO');
    expect(res.body.notes.data.notes).toBe('mis notas');
    await http().get('/interviews/00000000-0000-4000-8000-000000000000/prep').set('x-client-key', web()).expect(404);
  });

  it('AC8: agradecimiento solo si DONE; 409 con canales si no hay destinatario; crea un borrador, no envía', async () => {
    const a = await newApplication();
    const created = await http().post('/interviews').set('x-client-key', web()).send(iv({ applicationId: a.id, startsAt: '2099-12-22T10:00:00Z', interviewerName: 'Luis' })).expect(201);
    const id = created.body.id as string;
    await http().post(`/interviews/${id}/thank-you`).set('x-client-key', web()).send({}).expect(409);
    await http().post(`/interviews/${id}/done`).set('x-client-key', web()).expect(201);

    const noChannel = await http().post(`/interviews/${id}/thank-you`).set('x-client-key', web()).send({}).expect(409);
    expect(noChannel.body.channels).toEqual([expect.objectContaining({ id: channelId, value: `rrhh@${DOMAIN}` })]);
    expect(await prisma.outreachDraft.count({ where: { jobOpportunityId: a.jobOpportunityId } })).toBe(0);

    // Canal de otra empresa: rechazado.
    const other = await prisma.company.create({ data: { name: 'Otra S2', domain: 'otra-s2.example' } });
    const foreign = await prisma.contactChannel.create({ data: { companyId: other.id, type: 'EMAIL', value: 'x@otra-s2.example' } });
    await http().post(`/interviews/${id}/thank-you`).set('x-client-key', web()).send({ recipientChannelId: foreign.id }).expect(400);
    await prisma.contactChannel.delete({ where: { id: foreign.id } });
    await prisma.company.delete({ where: { id: other.id } });

    const ok = await http().post(`/interviews/${id}/thank-you`).set('x-client-key', web()).send({ recipientChannelId: channelId }).expect(201);
    expect(ok.body).toMatchObject({ status: 'DRAFT', recipientChannelId: channelId, jobOpportunityId: a.jobOpportunityId });
    expect(ok.body.subject).toContain('Gracias por la entrevista');
    expect(ok.body.body).toContain('Hola Luis');
    expect(await prisma.queuedSend.count({ where: { draftId: ok.body.id } })).toBe(0);

    // Sin canal en el body: usa el del último borrador de la candidatura.
    // Idempotente: mientras el borrador siga sin enviar, devuelve el mismo.
    const again = await http().post(`/interviews/${id}/thank-you`).set('x-client-key', web()).send({}).expect(201);
    expect(again.body.id).toBe(ok.body.id);
    expect(await prisma.outreachDraft.count({ where: { jobOpportunityId: a.jobOpportunityId } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { entityId: id, action: 'interview.thank_you_drafted' } })).toBe(1);
  });

  it('AC9: detectar, confirmar y agradecer no envían nada ni encolan', async () => {
    expect(sendSpy).not.toHaveBeenCalled();
    expect(await prisma.queuedSend.count({ where: { draft: { jobOpportunity: { company: { domain: DOMAIN } } } } })).toBe(0);
    expect(await prisma.communicationEvent.count({ where: { draft: { jobOpportunity: { company: { domain: DOMAIN } } } } })).toBe(0);
    expect(oppId).toBeTruthy();
    expect(proposalId).toBeTruthy();
    for (const path of ['accept', 'reject', 'reschedule']) {
      expect((await http().post(`/interviews/proposals/${proposalId}/${path}`).set('x-client-key', web()).send({})).status).toBe(404);
    }
  });
});
