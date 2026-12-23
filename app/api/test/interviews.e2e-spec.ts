import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAIL_SENDER, type MailSender } from '../src/modules/communications/mail-sender.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// B5-S1 · AC1, AC2, AC4, AC9, AC10 contra Postgres real (DEC-028).
describe('Interviews (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sendSpy = vi.fn(async (..._args: unknown[]) => ({ providerMessageId: 'spy' }));
  const sender: MailSender = { send: sendSpy as never };
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const NOBODY = '00000000-0000-4000-8000-000000000000';
  let applicationId: string;
  const applicationIds: string[] = [];

  async function newApplication(stage: 'PREPARING' | 'OFFER' = 'PREPARING') {
    // Una candidatura por oferta (unique): la primera usa oppId, las demás una oferta propia.
    let jobId = await opportunityId();
    if (applicationIds.length > 0) {
      const extra = await http()
        .post('/opportunities')
        .set('x-client-key', web())
        .send({ sourceId: sourceId, company: { name: 'Ñandú Ibérica', domain: 'interviews-co.example' }, title: `Backend Engineer ${applicationIds.length}`, originalUrl: `https://interviews-co.example/jobs/extra-${applicationIds.length}` })
        .expect(201);
      jobId = extra.body.id;
    }
    const app2 = await prisma.application.create({
      data: { targetType: 'JOB_OPPORTUNITY', jobOpportunityId: jobId, stage },
    });
    applicationIds.push(app2.id);
    return app2.id;
  }
  let oppId: string;
  let sourceId: string;
  async function opportunityId() {
    return oppId;
  }

  const cleanup = async () => {
    const apps = await prisma.application.findMany({ where: { jobOpportunity: { company: { domain: 'interviews-co.example' } } } });
    const ids = apps.map((a) => a.id);
    const interviews = await prisma.interview.findMany({ where: { applicationId: { in: ids } } });
    await prisma.auditEvent.deleteMany({
      where: { entityId: { in: [...ids, ...interviews.map((i) => i.id)] } },
    });
    await prisma.interview.deleteMany({ where: { applicationId: { in: ids } } });
    await prisma.application.deleteMany({ where: { id: { in: ids } } });
    await prisma.jobOpportunity.deleteMany({ where: { company: { domain: 'interviews-co.example' } } });
    await prisma.jobSource.deleteMany({ where: { name: 'Interviews Source' } });
    await prisma.company.deleteMany({ where: { domain: 'interviews-co.example' } });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue(sender)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
    await http().post('/companies').set('x-client-key', web()).send({ name: 'Ñandú Ibérica', domain: 'interviews-co.example' }).expect(201);
    const source = await http().post('/sources').set('x-client-key', web()).send({ name: 'Interviews Source', path: 'PORTAL', access: 'API' }).expect(201);
    const opp = await http()
      .post('/opportunities')
      .set('x-client-key', web())
      .send({ sourceId: source.body.id, company: { name: 'Ñandú Ibérica', domain: 'interviews-co.example' }, title: 'Backend Engineer', originalUrl: 'https://interviews-co.example/jobs/1' })
      .expect(201);
    oppId = opp.body.id;
    sourceId = source.body.id;
    applicationId = await newApplication();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  const body = (over: Record<string, unknown> = {}) => ({
    applicationId,
    startsAt: '2099-12-03T09:30:00Z',
    timeZone: 'Europe/Madrid',
    durationMin: 45,
    type: 'VIDEO',
    meetingUrl: 'https://meet.example.com/abc',
    ...over,
  });

  it('exige clave de cliente y valida el cuerpo', async () => {
    await http().get('/interviews').expect(401);
    await http().post('/interviews').set('x-client-key', web()).send(body({ timeZone: 'Mars/Base' })).expect(400);
    await http().post('/interviews').set('x-client-key', web()).send(body({ applicationId: NOBODY })).expect(404);
  });

  let interviewId: string;

  it('AC1/AC2: crea, avisa si falta enlace y la candidatura pasa a INTERVIEW (auditado)', async () => {
    const created = await http().post('/interviews').set('x-client-key', web()).send(body()).expect(201);
    interviewId = created.body.id;
    expect(created.body).toMatchObject({ status: 'SCHEDULED', icsSequence: 0, warnings: [] });
    expect(created.body.application).toMatchObject({ companyName: 'Ñandú Ibérica', jobTitle: 'Backend Engineer' });

    expect((await prisma.application.findUniqueOrThrow({ where: { id: applicationId } })).stage).toBe('INTERVIEW');
    const stage = await prisma.auditEvent.findMany({ where: { entityId: applicationId, action: 'application.stage_changed' } });
    expect(stage).toHaveLength(1);
    expect(stage[0].after).toMatchObject({ stage: 'INTERVIEW' });
    const ev = await prisma.auditEvent.findMany({ where: { entityId: interviewId } });
    expect(ev.map((e) => e.action)).toEqual(['interview.created']);

    const noLink = await http().post('/interviews').set('x-client-key', web()).send(body({ meetingUrl: undefined, startsAt: '2099-12-04T09:30:00Z' })).expect(201);
    expect(noLink.body.warnings).toEqual(['MISSING_MEETING_URL']);
  });

  it('AC2: nunca retrocede una etapa posterior', async () => {
    const offer = await newApplication('OFFER');
    await http().post('/interviews').set('x-client-key', web()).send(body({ applicationId: offer })).expect(201);
    expect((await prisma.application.findUniqueOrThrow({ where: { id: offer } })).stage).toBe('OFFER');
  });

  it('lista próximas/pasadas y por candidatura', async () => {
    const past = await http().post('/interviews').set('x-client-key', web()).send(body({ startsAt: '2020-01-01T10:00:00Z' })).expect(201);
    const upcoming = await http().get('/interviews?scope=upcoming').set('x-client-key', web()).expect(200);
    // Solo filas de la candidatura del test: la base puede tener otras.
    const mine = (rows: { id: string; startsAt: string; application: { id: string } }[]) =>
      rows.filter((i) => i.application.id === applicationId);
    const ids = mine(upcoming.body).map((i) => i.id);
    expect(ids).toContain(interviewId);
    expect(ids).not.toContain(past.body.id);
    const dates = mine(upcoming.body).map((i) => i.startsAt);
    expect([...dates].sort((a, b) => a.localeCompare(b))).toEqual(dates);
    const pastList = await http().get('/interviews?scope=past').set('x-client-key', web()).expect(200);
    expect(mine(pastList.body).map((i) => i.id)).toContain(past.body.id);
    const byApp = await http().get(`/interviews/by-application/${applicationId}`).set('x-client-key', web()).expect(200);
    expect(byApp.body.length).toBeGreaterThanOrEqual(3);
    await http().get('/interviews?scope=nope').set('x-client-key', web()).expect(400);
  });

  it('AC1/AC4: editar sube icsSequence y el .ics se sirve y registra la descarga', async () => {
    const edited = await http().patch(`/interviews/${interviewId}`).set('x-client-key', web()).send({ round: 'Técnica', status: 'DONE' }).expect(200);
    expect(edited.body).toMatchObject({ icsSequence: 1, round: 'Técnica', status: 'SCHEDULED' });
    await http().patch(`/interviews/${interviewId}`).set('x-client-key', web()).send({}).expect(400);

    const res = await http().get(`/interviews/${interviewId}/ics`).set('x-client-key', web()).expect(200);
    expect(res.headers['content-type']).toContain('text/calendar');
    expect(res.headers['content-disposition']).toBe('attachment; filename="entrevista-nandu-iberica-2099-12-03.ics"');
    expect(res.text).toContain('SEQUENCE:1');
    expect(res.text).toContain('SUMMARY:Entrevista · Ñandú Ibérica · Backend Engineer');
    expect(res.text).toContain('METHOD:PUBLISH');
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: interviewId } })).icsDownloadedSequence).toBe(1);
    await http().get(`/interviews/${NOBODY}/ics`).set('x-client-key', web()).expect(404);
  });

  it('cancelar: STATUS:CANCELLED con SEQUENCE mayor; DONE solo desde SCHEDULED; todo auditado', async () => {
    const done = await http().post('/interviews').set('x-client-key', web()).send(body({ startsAt: '2099-12-05T09:30:00Z' })).expect(201);
    await http().post(`/interviews/${done.body.id}/done`).set('x-client-key', web()).expect(201);
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: done.body.id } })).status).toBe('DONE');

    await http().post(`/interviews/${interviewId}/cancel`).set('x-client-key', web()).expect(201);
    await http().post(`/interviews/${interviewId}/cancel`).set('x-client-key', web()).expect(201);
    await http().post(`/interviews/${interviewId}/done`).set('x-client-key', web()).expect(409);
    await http().patch(`/interviews/${interviewId}`).set('x-client-key', web()).send({ round: 'x' }).expect(409);
    const ics = await http().get(`/interviews/${interviewId}/ics`).set('x-client-key', web()).expect(200);
    expect(ics.text).toContain('STATUS:CANCELLED');
    expect(ics.text).toContain('SEQUENCE:2');
    expect(ics.text).toContain(`UID:interview-${interviewId}@findwork`);

    const actions = (await prisma.auditEvent.findMany({ where: { entityId: interviewId } })).map((e) => e.action).sort((a, b) => a.localeCompare(b));
    expect(actions).toEqual(['interview.cancelled', 'interview.created', 'interview.updated']);
  });

  it('editar: icsSequence solo sube con campos del .ics; recordatorios solo si cambia startsAt', async () => {
    const c = await http().post('/interviews').set('x-client-key', web()).send(body({ startsAt: '2099-11-01T09:30:00Z' })).expect(201);
    const id = c.body.id;
    await prisma.interview.update({ where: { id }, data: { reminder24hSentAt: new Date(), reminder1hSentAt: new Date() } });
    const notes = await http().patch(`/interviews/${id}`).set('x-client-key', web()).send({ notes: 'n', prepNotes: 'p', interviewerEmail: 'a@b.test' }).expect(200);
    expect(notes.body.icsSequence).toBe(0);
    const same = await http().patch(`/interviews/${id}`).set('x-client-key', web()).send({ startsAt: '2099-11-01T09:30:00Z', round: 'RRHH' }).expect(200);
    expect(same.body.icsSequence).toBe(1);
    let row = await prisma.interview.findUniqueOrThrow({ where: { id } });
    expect(row.reminder24hSentAt).not.toBeNull();
    await http().patch(`/interviews/${id}`).set('x-client-key', web()).send({ startsAt: '2099-11-02T09:30:00Z' }).expect(200);
    row = await prisma.interview.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ icsSequence: 2, reminder24hSentAt: null, reminder1hSentAt: null });
  });

  it('editar: DONE solo admite notes y prepNotes', async () => {
    const c = await http().post('/interviews').set('x-client-key', web()).send(body({ startsAt: '2099-11-03T09:30:00Z' })).expect(201);
    await http().post(`/interviews/${c.body.id}/done`).set('x-client-key', web()).expect(201);
    await http().patch(`/interviews/${c.body.id}`).set('x-client-key', web()).send({ round: 'x' }).expect(409);
    await http().patch(`/interviews/${c.body.id}`).set('x-client-key', web()).send({ notes: 'ok', round: 'x' }).expect(409);
    const ok = await http().patch(`/interviews/${c.body.id}`).set('x-client-key', web()).send({ notes: 'ok', prepNotes: 'p' }).expect(200);
    expect(ok.body).toMatchObject({ notes: 'ok', icsSequence: 0 });
  });

  it('descargar el .ics no cambia updatedAt y DTSTAMP es la hora de generación', async () => {
    const c = await http().post('/interviews').set('x-client-key', web()).send(body({ startsAt: '2099-11-04T09:30:00Z' })).expect(201);
    await prisma.$executeRaw`UPDATE "Interview" SET "updatedAt" = '2020-01-01T00:00:00Z' WHERE id = ${c.body.id}`;
    const before = await prisma.interview.findUniqueOrThrow({ where: { id: c.body.id } });
    const res = await http().get(`/interviews/${c.body.id}/ics`).set('x-client-key', web()).expect(200);
    const after = await prisma.interview.findUniqueOrThrow({ where: { id: c.body.id } });
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect(after.icsDownloadedSequence).toBe(0);
    const stamp = /DTSTAMP:(\d{8}T\d{6}Z)/.exec(res.text)![1];
    expect(stamp.startsWith('2020')).toBe(false);
  });

  it('AC2: creaciones en paralelo auditan un solo stage_changed', async () => {
    const a = await newApplication();
    await Promise.all(
      [1, 2, 3].map((n) => http().post('/interviews').set('x-client-key', web()).send(body({ applicationId: a, startsAt: `2099-10-0${n}T09:30:00Z` })).expect(201)),
    );
    const ev = await prisma.auditEvent.findMany({ where: { entityId: a, action: 'application.stage_changed' } });
    expect(ev).toHaveLength(1);
    expect((await prisma.application.findUniqueOrThrow({ where: { id: a } })).stage).toBe('INTERVIEW');
  });

  it('AC2: OFFER no cambia ni audita stage_changed', async () => {
    const o = await newApplication('OFFER');
    await http().post('/interviews').set('x-client-key', web()).send(body({ applicationId: o })).expect(201);
    expect(await prisma.auditEvent.count({ where: { entityId: o, action: 'application.stage_changed' } })).toBe(0);
  });

  it('AC9: no existe ruta que responda a la empresa y nada de lo anterior envía ni crea borradores', async () => {
    for (const path of ['accept', 'reject', 'decline', 'reschedule', 'respond', 'reply']) {
      const r = await http().post(`/interviews/${interviewId}/${path}`).set('x-client-key', web()).send({});
      expect(r.status).toBe(404);
    }
    expect(sendSpy).not.toHaveBeenCalled();
    expect(await prisma.outreachDraft.count({ where: { jobOpportunityId: oppId } })).toBe(0);
    expect(await prisma.queuedSend.count({ where: { draft: { jobOpportunityId: oppId } } })).toBe(0);
    expect(await prisma.communicationEvent.count({ where: { draft: { jobOpportunityId: oppId } } })).toBe(0);
  });

  it('AC10: borrar la candidatura borra sus entrevistas (ON DELETE CASCADE)', async () => {
    const tmp = await newApplication();
    const i = await http().post('/interviews').set('x-client-key', web()).send(body({ applicationId: tmp })).expect(201);
    await prisma.application.delete({ where: { id: tmp } });
    expect(await prisma.interview.findUnique({ where: { id: i.body.id } })).toBeNull();
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: [i.body.id, tmp] } } });
  });
});
