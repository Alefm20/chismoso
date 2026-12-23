import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { MAIL_SENDER, type MailSendInput } from '../src/modules/communications/mail-sender.js';
import { ProfileService } from '../src/modules/profile/profile.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// B2 · S5. El agente (clave plugin) prepara y propone; solo la persona (clave web) confirma = aprueba y envía.
describe('Application email tools (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  const sent: MailSendInput[] = [];
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'fw-s5-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue({ requiresAccount: false, send: (i: MailSendInput) => (sent.push(i), Promise.resolve({ providerMessageId: `gm-${sent.length}` })) })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const profile = await app.get(ProfileService).getOrCreateProfile();
    const content = { header: { name: 'Ana Pérez', title: 'Ingeniera', email: 'ana@example.com', links: [] }, sections: [] };
    await prisma.resumeMaster.upsert({ where: { profileId: profile.id }, create: { profileId: profile.id, sourceResumeId: '', content }, update: { content } });
  });

  afterAll(async () => {
    await prisma.actionProposal.deleteMany();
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

  let opportunityId: string;
  let applicationId: string;
  let draftId: string;

  it('prepare crea la candidatura con canal EMAIL y plantilla sugerida; repetirlo la recupera', async () => {
    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Mail Co', domain: 'mail-co.example' }).expect(201);
    await http().post(`/companies/${company.body.id}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: 'rrhh@mail-co.example' }).expect(201);
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: 'Mail Source', path: 'PORTAL', access: 'API' }).expect(201);
    opportunityId = (await http().post('/opportunities').set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: 'Mail Co', domain: 'mail-co.example' }, title: 'Ingeniero Backend', originalUrl: 'https://mail-co.example/jobs/1' }).expect(201)).body.id;
    const first = await http().post('/applications/prepare').set('x-client-key', pluginKey()).send({ jobOpportunityId: opportunityId }).expect(200);
    applicationId = first.body.applicationId;
    expect(first.body).toMatchObject({ created: true, channel: 'EMAIL', recipient: { value: 'rrhh@mail-co.example' }, template: { key: 'tech' } });
    const again = await http().post('/applications/prepare').set('x-client-key', pluginKey()).send({ jobOpportunityId: opportunityId }).expect(200);
    expect(again.body).toMatchObject({ applicationId, created: false, attemptId: first.body.attemptId });
    expect(await prisma.application.count({ where: { jobOpportunityId: opportunityId } })).toBe(1);
  });

  it('GET /applications/:id trae la oferta y la empresa (la página de la candidatura no necesita listar todo)', async () => {
    const res = await http().get(`/applications/${applicationId}`).set('x-client-key', webKey()).expect(200);
    expect(res.body).toMatchObject({ id: applicationId, jobOpportunity: { title: 'Ingeniero Backend', originalUrl: 'https://mail-co.example/jobs/1', company: { name: 'Mail Co' } } });
    await http().get('/applications/00000000-0000-4000-8000-000000000000').set('x-client-key', webKey()).expect(404);
  });

  it('choose_email_template devuelve clave, motivo y las 5 plantillas', async () => {
    const res = await http().get(`/applications/${applicationId}/email-template`).set('x-client-key', pluginKey()).expect(200);
    expect(res.body.key).toBe('tech');
    expect(res.body.templates).toHaveLength(5);
  });

  it('preview deja borrador con plantilla + CV adjunto y devuelve el render con la firma verificada', async () => {
    await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', pluginKey())
      .send({ kind: 'CV_PDF', contentBase64: Buffer.from('%PDF-1.4 s5').toString('base64') }).expect(201);
    const res = await http().post(`/applications/${applicationId}/email-preview`).set('x-client-key', pluginKey())
      .send({ subject: 'Candidatura Ingeniero Backend', body: 'Hola,\n\nMe interesa el puesto.' }).expect(200);
    draftId = res.body.draftId;
    expect(res.body.html).toContain('Ana Pérez');
    expect(res.body.attachment.filename).toBe('CV_Ana_Perez_Mail_Co_Ingeniero_Backend.pdf');
    // Mismo contenido: no crea otra versión.
    const again = await http().post(`/applications/${applicationId}/email-preview`).set('x-client-key', pluginKey())
      .send({ subject: 'Candidatura Ingeniero Backend', body: 'Hola,\n\nMe interesa el puesto.' }).expect(200);
    expect(again.body.draftId).toBe(draftId);
  });

  it('vista previa de un borrador guardado y descarga del artefacto (solo la persona)', async () => {
    const pv = await http().get(`/drafts/${draftId}/email-preview`).set('x-client-key', webKey()).expect(200);
    expect(pv.body).toMatchObject({ draftId, templateKey: 'tech', suggested: { key: 'tech' }, attachment: { filename: 'CV_Ana_Perez_Mail_Co_Ingeniero_Backend.pdf' } });
    expect(pv.body.html).toContain('Ana Pérez');
    const art = await prisma.applicationArtifact.findFirstOrThrow({ where: { applicationId } });
    const file = await http().get(`/applications/${applicationId}/artifacts/${art.id}/file`).set('x-client-key', webKey()).expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    await http().get(`/applications/${applicationId}/artifacts/${art.id}/file`).set('x-client-key', pluginKey()).expect(403);
  });

  it('el agente no puede aprobar ni enviar; solo proponer', async () => {
    await http().post('/approvals').set('x-client-key', pluginKey()).send({ draftId, channel: 'CLI' }).expect(400);
    await http().post(`/communications/send/${draftId}`).set('x-client-key', pluginKey()).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    expect(sent).toHaveLength(0);
  });

  it('confirmar SIN aprobación previa desde la vista previa no envía ni aprueba (needs_preview_approval)', async () => {
    const proposal = await http().post('/assistant/proposals').set('x-client-key', pluginKey()).send({ tool: 'application_email', params: { draftId } }).expect(201);
    expect(proposal.body.summary).toContain(`/applications/${applicationId}`);
    await http().post(`/assistant/proposals/${proposal.body.id}/confirm`).set('x-client-key', webKey()).expect(200).expect((r) => expect(r.body.status).toBe('FAILED'));
    expect(sent).toHaveLength(0);
    expect(await prisma.outreachApproval.count({ where: { draftId } })).toBe(0);
    const row = await prisma.actionProposal.findUniqueOrThrow({ where: { id: proposal.body.id } });
    expect(row.status).toBe('FAILED');
    expect(row.error).toContain('needs_preview_approval');
  });

  it('con la aprobación de la persona desde la vista previa, confirmar envía HTML + PDF una sola vez', async () => {
    const proposal = await http().post('/assistant/proposals').set('x-client-key', pluginKey()).send({ tool: 'application_email', params: { draftId } }).expect(201);
    expect(sent).toHaveLength(0);
    await http().post('/approvals').set('x-client-key', webKey()).send({ draftId, channel: 'DASHBOARD' }).expect(201);
    await http().post(`/assistant/proposals/${proposal.body.id}/confirm`).set('x-client-key', pluginKey()).expect(403);
    await http().post(`/assistant/proposals/${proposal.body.id}/confirm`).set('x-client-key', webKey()).expect(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain('<html');
    expect(sent[0].mimeAttachments?.[0].filename).toBe('CV_Ana_Perez_Mail_Co_Ingeniero_Backend.pdf');
    const attempt = await prisma.submissionAttempt.findFirstOrThrow({ where: { applicationId, channel: 'EMAIL' } });
    expect(attempt).toMatchObject({ status: 'SENT', gmailMessageId: 'gm-1' });
    await http().post(`/assistant/proposals/${proposal.body.id}/confirm`).set('x-client-key', webKey()).expect(409);
    expect(sent).toHaveLength(1);
  });
});
