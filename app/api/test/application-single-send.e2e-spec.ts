import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAIL_SENDER, MailSendError, type MailSendInput } from '../src/modules/communications/mail-sender.js';
import { ProfileService } from '../src/modules/profile/profile.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// B2 · S12 (revisión). Una candidatura por correo sale UNA vez aunque haya envíos concurrentes, un resultado
// desconocido o borradores derivados sin adjunto; los seguimientos y agradecimientos no se ven afectados.
describe('Application email is sent once (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  const sent: MailSendInput[] = [];
  let mode: 'ok' | 'unknown' = 'ok';
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const PDF = Buffer.from('%PDF-1.4 cv e2e s12');

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'fw-s12-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue({
        requiresAccount: false,
        send: async (input: MailSendInput) => {
          await new Promise((r) => setTimeout(r, 30));
          if (mode === 'unknown') throw new MailSendError('OUTCOME_UNKNOWN', 'sin respuesta');
          sent.push(input);
          return { providerMessageId: `gm-${sent.length}` };
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const profile = await app.get(ProfileService).getOrCreateProfile();
    const content = { header: { name: 'ANA PÉREZ', title: 'Ingeniera', email: 'ana@example.com', phone: '+34 600 000 000', links: [] }, sections: [] };
    await prisma.resumeMaster.upsert({ where: { profileId: profile.id }, create: { profileId: profile.id, sourceResumeId: '', content }, update: { content } });
  });

  afterAll(async () => {
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.submissionAttempt.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.applicationArtifact.deleteMany();
    await prisma.application.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await prisma.resumeMaster.deleteMany();
    await app.close();
    delete process.env.RESUME_STORAGE_DIR;
    await rm(storageDir, { recursive: true, force: true });
  });

  interface Ctx { applicationId: string; opportunityId: string; channelId: string; artifactId: string }
  let n = 0;
  async function setupApplication(): Promise<Ctx> {
    n += 1;
    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: `Once Co ${n}`, domain: `once-${n}.example` }).expect(201);
    const channelId = (await http().post(`/companies/${company.body.id}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: `rrhh@once-${n}.example` }).expect(201)).body.id;
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: `Once Source ${n}`, path: 'PORTAL', access: 'API' }).expect(201);
    const opportunityId = (await http().post('/opportunities').set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: `Once Co ${n}`, domain: `once-${n}.example` }, title: 'Ingeniero Backend', originalUrl: `https://once-${n}.example/jobs/1` }).expect(201)).body.id;
    const applicationId = (await http().post('/applications').set('x-client-key', webKey()).send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId }).expect(201)).body.id;
    const artifactId = (await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF', contentBase64: PDF.toString('base64'), filename: 'cv.pdf' }).expect(201)).body.id;
    await http().post(`/applications/${applicationId}/attempts`).set('x-client-key', webKey()).send({ channel: 'EMAIL' }).expect(201);
    return { applicationId, opportunityId, channelId, artifactId };
  }
  const draftFor = (c: Ctx, extra: Record<string, unknown> = {}) =>
    http().post('/drafts').set('x-client-key', webKey()).send({
      targetType: 'JOB_OPPORTUNITY', jobOpportunityId: c.opportunityId, recipientChannelId: c.channelId,
      subject: 'Candidatura', body: 'Hola,\n\nMe interesa.', templateKey: 'tech', attachments: [`artifact:${c.artifactId}`], ...extra,
    });
  const approve = (id: string) => http().post('/approvals').set('x-client-key', webKey()).send({ draftId: id, channel: 'DASHBOARD' });
  const send = (id: string) => http().post(`/communications/send/${id}`).set('x-client-key', webKey());

  it('two application drafts sent at the same time: only one leaves, the other is blocked without spending its approval', async () => {
    mode = 'ok';
    const before = sent.length;
    const c = await setupApplication();
    const a = (await draftFor(c, { subject: 'Candidatura A' }).expect(201)).body.id as string;
    const b = (await draftFor(c, { subject: 'Candidatura B', body: 'Hola,\n\nOtra versión.' }).expect(201)).body.id as string;
    await approve(a).expect(201);
    await approve(b).expect(201);
    const [ra, rb] = await Promise.all([send(a), send(b)]);
    expect([ra.status, rb.status].sort()).toEqual([201, 409]);
    const blocked = ra.status === 409 ? ra : rb;
    expect(blocked.body).toMatchObject({ reason: 'application_already_sent' });
    expect(sent.length - before).toBe(1);
    const loser = ra.status === 409 ? a : b;
    expect(await prisma.outreachApproval.count({ where: { draftId: loser, usedAt: null } })).toBe(1);
  });

  it('an unknown outcome (no SENT attempt recorded) still blocks a second application draft', async () => {
    const c = await setupApplication();
    const a = (await draftFor(c, { subject: 'Candidatura A' }).expect(201)).body.id as string;
    const b = (await draftFor(c, { subject: 'Candidatura B', body: 'Hola,\n\nOtra.' }).expect(201)).body.id as string;
    await approve(a).expect(201);
    await approve(b).expect(201);
    mode = 'unknown';
    const before = sent.length;
    await send(a);
    mode = 'ok';
    expect(await prisma.submissionAttempt.count({ where: { applicationId: c.applicationId, status: 'SENT' } })).toBe(0);
    const res = await send(b).expect(409);
    expect(res.body).toMatchObject({ reason: 'application_already_sent' });
    expect(sent.length).toBe(before);
    expect(await prisma.outreachApproval.count({ where: { draftId: b, usedAt: null } })).toBe(1);
  });

  it('a sent version cannot be revised (no derived "new" draft without the CV), and a draft derived from an application draft stays one', async () => {
    const c = await setupApplication();
    const first = (await draftFor(c).expect(201)).body.id as string;
    await approve(first).expect(201);
    await send(first).expect(201);
    await http().patch(`/drafts/${first}/revise`).set('x-client-key', webKey()).send({ attachments: [], templateKey: null }).expect(409);

    // Un borrador pendiente al que se le quita el adjunto sigue contando como de candidatura.
    const pending = (await draftFor(c, { subject: 'Pendiente', body: 'Hola,\n\nPendiente.' }).expect(201)).body.id as string;
    const stripped = (await http().patch(`/drafts/${pending}/revise`).set('x-client-key', webKey()).send({ attachments: [] }).expect(200)).body.id as string;
    await approve(stripped).expect(201);
    expect((await send(stripped).expect(409)).body).toMatchObject({ reason: 'application_already_sent' });
  });

  it('follow-ups and thank-yous (template inherited, no CV) still send; a follow-up that re-attaches the CV is blocked', async () => {
    const c = await setupApplication();
    const first = (await draftFor(c).expect(201)).body.id as string;
    await approve(first).expect(201);
    await send(first).expect(201);
    const thanks = (await draftFor(c, { attachments: [], templateKey: undefined, subject: 'Gracias por la entrevista', body: 'Gracias por vuestro tiempo.' }).expect(201)).body;
    expect(thanks.templateKey).toBe('tech'); // heredada, como el agradecimiento real
    await approve(thanks.id).expect(201);
    await send(thanks.id).expect(201);
    const reattach = (await draftFor(c, { subject: 'Seguimiento con CV', body: 'Reenvío mi CV.' }).expect(201)).body.id as string;
    await approve(reattach).expect(201);
    expect((await send(reattach).expect(409)).body).toMatchObject({ reason: 'application_already_sent' });
  });

  it('email-sent returns the recipient, the SENT event date and the exact render when nothing changed since', async () => {
    const c = await setupApplication();
    const first = (await draftFor(c).expect(201)).body.id as string;
    await approve(first).expect(201);
    await send(first).expect(201);
    const info = (await http().get(`/applications/${c.applicationId}/email-sent`).set('x-client-key', webKey()).expect(200)).body;
    expect(info).toMatchObject({ sent: true, recipient: `rrhh@once-${n}.example`, reconstructed: true, attachment: { filename: expect.stringMatching(/^CV_Ana_Perez_/) } });
    expect(info.html).toContain('<html');
    // Cambia el perfil: el render de hoy ya no es el enviado.
    const profile = await app.get(ProfileService).getOrCreateProfile();
    await prisma.resumeMaster.update({ where: { profileId: profile.id }, data: { content: { header: { name: 'ANA PÉREZ', title: 'Otro título', email: 'ana@example.com', phone: '+34 600 000 000', links: [] }, sections: [] } } });
    const changed = (await http().get(`/applications/${c.applicationId}/email-sent`).set('x-client-key', webKey()).expect(200)).body;
    expect(changed).toMatchObject({ sent: true, html: null, reconstructed: false, subject: 'Candidatura' });
  });
});
