import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { buildMimeMessage } from '../src/modules/communications/mime.js';
import { MAIL_SENDER, type MailSendInput } from '../src/modules/communications/mail-sender.js';
import { ProfileService } from '../src/modules/profile/profile.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// B2 · S4. Integración contra Postgres real (DEC-028): la aprobación cubre plantilla y PDF;
// cualquier cambio posterior bloquea el envío; sale multipart una sola vez.
describe('Templated send with CV attachment (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  const sent: MailSendInput[] = [];
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const PDF = Buffer.from('%PDF-1.4 cv e2e s4');

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'fw-s4-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue({
        requiresAccount: false,
        send: (input: MailSendInput) => {
          sent.push(input);
          return Promise.resolve({ providerMessageId: `gm-${sent.length}` });
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const profile = await app.get(ProfileService).getOrCreateProfile();
    await prisma.resumeMaster.upsert({
      where: { profileId: profile.id },
      create: { profileId: profile.id, sourceResumeId: '', content: { header: { name: 'Ana Pérez', title: 'Ingeniera', email: 'ana@example.com', phone: '+34 600 000 000', links: [] }, sections: [] } },
      update: { content: { header: { name: 'Ana Pérez', title: 'Ingeniera', email: 'ana@example.com', phone: '+34 600 000 000', links: [] }, sections: [] } },
    });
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

  let applicationId: string;
  let opportunityId: string;
  let channelId: string;
  let artifactId: string;
  let attemptId: string;
  let draftId: string;

  const newDraft = (extra: Record<string, unknown> = {}) =>
    http().post('/drafts').set('x-client-key', webKey()).send({
      targetType: 'JOB_OPPORTUNITY',
      jobOpportunityId: opportunityId,
      recipientChannelId: channelId,
      subject: 'Candidatura Ingeniero Backend',
      body: 'Hola,\n\nMe interesa el puesto.',
      templateKey: 'tech',
      attachments: [`artifact:${artifactId}`],
      ...extra,
    });
  const approve = (id: string) => http().post('/approvals').set('x-client-key', webKey()).send({ draftId: id, channel: 'DASHBOARD' });
  const send = (id: string) => http().post(`/communications/send/${id}`).set('x-client-key', webKey());

  it('sets up the opportunity, application, CV artifact and an EMAIL attempt', async () => {
    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Tpl Co', domain: 'tpl-co.example' }).expect(201);
    channelId = (await http().post(`/companies/${company.body.id}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: 'rrhh@tpl-co.example' }).expect(201)).body.id;
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: 'Tpl Source', path: 'PORTAL', access: 'API' }).expect(201);
    opportunityId = (await http().post('/opportunities').set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: 'Tpl Co', domain: 'tpl-co.example' }, title: 'Ingeniero Backend', originalUrl: 'https://tpl-co.example/jobs/1' }).expect(201)).body.id;
    applicationId = (await http().post('/applications').set('x-client-key', webKey()).send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId }).expect(201)).body.id;
    artifactId = (await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF', contentBase64: PDF.toString('base64'), filename: 'cv.pdf' }).expect(201)).body.id;
    attemptId = (await http().post(`/applications/${applicationId}/attempts`).set('x-client-key', webKey()).send({ channel: 'EMAIL' }).expect(201)).body.id;
  });

  it('stores the template on the draft with the current version and approves its exact render', async () => {
    const res = await newDraft().expect(201);
    draftId = res.body.id;
    expect(res.body).toMatchObject({ templateKey: 'tech', templateVersion: 2 });
    const approval = await approve(draftId).expect(201);
    expect(approval.body.approvedHash).not.toBe(res.body.contentHash);
    expect(approval.body.approvedAttachments).toEqual([
      { artifactId, sha256: createHash('sha256').update(PDF).digest('hex'), filename: 'CV_Ana_Perez_Tpl_Co_Ingeniero_Backend.pdf' },
    ]);
  });

  it('blocks the send if the PDF bytes changed after approval (sha256) and does not spend the approval', async () => {
    const file = (await readdir(storageDir)).find((f) => f.endsWith('.pdf')) as string;
    const original = join(storageDir, file);
    await writeFile(original, Buffer.from('%PDF-1.4 tampered'));
    await send(draftId).expect(403);
    expect(sent).toHaveLength(0);
    await writeFile(original, PDF); // restaurado
    expect(await prisma.outreachApproval.count({ where: { draftId, usedAt: null } })).toBe(1);
  });

  it('blocks the send if the template changed on the same draft after approval', async () => {
    await prisma.outreachDraft.update({ where: { id: draftId }, data: { templateKey: 'executive' } });
    await send(draftId).expect(403);
    await prisma.outreachDraft.update({ where: { id: draftId }, data: { templateKey: 'tech' } });
    expect(sent).toHaveLength(0);
  });

  it('revising with another template supersedes the approval (a new approval is needed)', async () => {
    const revised = await http().patch(`/drafts/${draftId}/revise`).set('x-client-key', webKey()).send({ templateKey: 'creative' }).expect(200);
    expect(revised.body).toMatchObject({ templateKey: 'creative', templateVersion: 2 });
    await send(revised.body.id).expect(403);
    const back = await http().patch(`/drafts/${revised.body.id}/revise`).set('x-client-key', webKey()).send({ templateKey: 'tech' }).expect(200);
    draftId = back.body.id;
  });

  it('sends multipart (text + HTML + named PDF) exactly once, via the guard, and records the evidence', async () => {
    await approve(draftId).expect(201);
    const res = await send(draftId).expect(201);
    expect(res.body.type).toBe('SENT');
    expect(sent).toHaveLength(1);
    const input = sent[0];
    expect(input.html).toContain('<html');
    expect(input.body).toContain('Ana Pérez');
    expect(input.attachments).toEqual([]);
    expect(input.mimeAttachments?.[0]).toMatchObject({ filename: 'CV_Ana_Perez_Tpl_Co_Ingeniero_Backend.pdf', contentType: 'application/pdf' });
    expect(input.mimeAttachments?.[0].content.equals(PDF)).toBe(true);

    const mime = buildMimeMessage({ from: 'ana@example.com', to: 'rrhh@tpl-co.example', subject: 's', body: input.body, html: input.html, attachments: input.mimeAttachments });
    expect(mime).toMatch(/Content-Type: multipart\/mixed; boundary=/i);
    expect(mime).toMatch(/multipart\/alternative/i);
    expect(mime).toMatch(/Content-Type: text\/html/i);
    expect(mime).toMatch(/filename="?CV_Ana_Perez_Tpl_Co_Ingeniero_Backend\.pdf/i);

    // Una sola vez: la aprobación ya está gastada.
    await send(draftId).expect(403);
    expect(sent).toHaveLength(1);

    const attempt = await prisma.submissionAttempt.findUniqueOrThrow({ where: { id: attemptId } });
    expect(attempt).toMatchObject({ status: 'SENT', gmailMessageId: 'gm-1', outreachDraftId: draftId });
  });

  it('a follow-up to the same company inherits the template of the first application (B2-S7)', async () => {
    const followUp = await newDraft({ templateKey: undefined, attachments: [], subject: 'Seguimiento', body: 'Quería saber cómo va el proceso.' }).expect(201);
    expect(followUp.body).toMatchObject({ templateKey: 'tech', templateVersion: 2 });
    // Una plantilla explícita manda sobre la heredada.
    const explicit = await newDraft({ templateKey: 'minimal', attachments: [], subject: 'Seguimiento 2', body: 'Otro.' }).expect(201);
    expect(explicit.body.templateKey).toBe('minimal');
    // Y la herencia no toca los correos de otra empresa: texto plano como siempre.
    const other = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Plain Co', domain: 'plain-co.example' }).expect(201);
    const otherChannel = (await http().post(`/companies/${other.body.id}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: 'rrhh@plain-co.example' }).expect(201)).body.id;
    const plain = await newDraft({ templateKey: undefined, attachments: [], recipientChannelId: otherChannel, subject: 'Hola', body: 'Texto.' }).expect(201);
    expect(plain.body.templateKey).toBeNull();
  });

  it('S12: a second application email is blocked with application_already_sent without spending the approval; a follow-up still sends', async () => {
    const before = sent.length;
    const second = await newDraft({ subject: 'Candidatura otra vez', body: 'Hola de nuevo,\n\nOtra candidatura.' }).expect(201);
    await approve(second.body.id).expect(201);
    const res = await send(second.body.id).expect(409);
    expect(res.body).toMatchObject({ reason: 'application_already_sent' });
    expect(sent).toHaveLength(before);
    expect(await prisma.outreachApproval.count({ where: { draftId: second.body.id, usedAt: null } })).toBe(1);

    const followUp = await newDraft({ templateKey: undefined, attachments: [], subject: 'Seguimiento real', body: 'Seguimos en contacto.' }).expect(201);
    await approve(followUp.body.id).expect(201);
    await send(followUp.body.id).expect(201);
    expect(sent).toHaveLength(before + 1);
    expect(sent[sent.length - 1].mimeAttachments).toBeUndefined();
  });

  it('S12: prepare and email-preview answer 409 already_sent; email-sent returns the real sent email read-only', async () => {
    const drafts = await prisma.outreachDraft.count();
    const preview = await http().post(`/applications/${applicationId}/email-preview`).set('x-client-key', webKey()).send({ subject: 'Otro', body: 'Texto' }).expect(409);
    expect(preview.body).toMatchObject({ reason: 'already_sent', draftId: expect.any(String) });
    const prepare = await http().post('/applications/prepare').set('x-client-key', webKey()).send({ jobOpportunityId: opportunityId }).expect(409);
    expect(prepare.body).toMatchObject({ reason: 'already_sent' });
    expect(await prisma.outreachDraft.count()).toBe(drafts);

    const info = await http().get(`/applications/${applicationId}/email-sent`).set('x-client-key', webKey()).expect(200);
    expect(info.body).toMatchObject({ sent: true, subject: 'Candidatura Ingeniero Backend', templateKey: 'tech', attachment: { filename: 'CV_Ana_Perez_Tpl_Co_Ingeniero_Backend.pdf' } });
    expect(info.body.html).toContain('<html');
    expect(typeof info.body.sentAt).toBe('string');
  });

  it('a plain draft (no template, no attachment) keeps sending text/plain as before', async () => {
    const other = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Plain Two', domain: 'plain-two.example' }).expect(201);
    const channel = (await http().post(`/companies/${other.body.id}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: 'rrhh@plain-two.example' }).expect(201)).body.id;
    const plain = await newDraft({ templateKey: undefined, attachments: [], recipientChannelId: channel, subject: 'Texto plano', body: 'Solo texto.' }).expect(201);
    await approve(plain.body.id).expect(201);
    await send(plain.body.id).expect(201);
    const input = sent[sent.length - 1];
    expect(input.html).toBeUndefined();
    expect(input.mimeAttachments).toBeUndefined();
    expect(input.body).toContain('Solo texto.');
  });

  it('the Gmail MCP verifier still refuses attachments and cannot authorize a draft with an artifact', async () => {
    const d = await newDraft({ subject: 'Para MCP' }).expect(201);
    await approve(d.body.id).expect(201);
    const res = await http().post('/approvals/verify').set('x-client-key', process.env.PLUGIN_CLIENT_KEY as string)
      .send({ to: 'rrhh@tpl-co.example', subject: 'Para MCP', body: d.body.body, consume: false });
    expect(res.body.allowed).toBe(false);
  });
});
