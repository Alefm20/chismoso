import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { ApplicationPackageService } from '../src/modules/applications/application-package.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Application package (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;

  let storageDir: string;
  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'fw-artifacts-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.submissionAttempt.deleteMany();
    await prisma.applicationArtifact.deleteMany();
    await prisma.application.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await app.close();
    delete process.env.RESUME_STORAGE_DIR;
    await rm(storageDir, { recursive: true, force: true });
  });

  let applicationId: string;
  let opportunityId: string;
  const http = () => request(app.getHttpServer());

  it('sets up an opportunity and an application', async () => {
    const source = await http().post('/sources').set('x-client-key', webKey())
      .send({ name: 'Pkg Source', path: 'PORTAL', access: 'API' }).expect(201);
    const opp = await http().post('/opportunities').set('x-client-key', webKey())
      .send({
        sourceId: source.body.id,
        company: { name: 'Pkg Co', domain: 'pkg-co.example' },
        title: 'Engineer',
        originalUrl: 'https://pkg-co.example/jobs/1',
      }).expect(201);
    opportunityId = opp.body.id;
    const res = await http().post('/applications').set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId }).expect(201);
    applicationId = res.body.id;
  });

  it('rejects a second application for the same opportunity (409)', async () => {
    await http().post('/applications').set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId }).expect(409);
  });

  it('creates versioned artifacts with a server-computed hash', async () => {
    const a = await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'COVER_LETTER_TEXT', content: 'Hola' }).expect(201);
    expect(a.body.version).toBe(1);
    expect(a.body.sha256).toBe(createHash('sha256').update('Hola').digest('hex'));
    const b = await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'COVER_LETTER_TEXT', content: 'Hola 2' }).expect(201);
    expect(b.body.version).toBe(2);
    expect(b.body.sha256).not.toBe(a.body.sha256);
    const list = await http().get(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey()).expect(200);
    expect(list.body).toHaveLength(2);
  });

  it('stores PDF bytes server-side with a server-generated key and verifies them on read', async () => {
    const bytes = Buffer.from('%PDF-1.4 e2e');
    const res = await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF', contentBase64: bytes.toString('base64'), filename: 'CV.pdf' }).expect(201);
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(res.body).toMatchObject({ sha256: hash, storageKey: `${hash}.pdf`, version: 1 });
    // storageKey del cliente: rechazada.
    await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF', contentBase64: bytes.toString('base64'), storageKey: '../../etc/passwd' }).expect(400);
    const read = await app.get(ApplicationPackageService).readArtifactBytes(applicationId, res.body.id);
    expect(read.bytes.equals(bytes)).toBe(true);
  });

  it('validates the artifact body', async () => {
    await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'NOPE', content: 'x' }).expect(400);
    await http().post(`/applications/${applicationId}/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF' }).expect(400);
    await http().post(`/applications/00000000-0000-4000-8000-000000000000/artifacts`).set('x-client-key', webKey())
      .send({ kind: 'CV_PDF', content: 'x' }).expect(404);
  });

  it('records a FORM attempt and marks it PRESENTED_UNVERIFIED, then PRESENTED with ATS evidence', async () => {
    const att = await http().post(`/applications/${applicationId}/attempts`).set('x-client-key', webKey())
      .send({ channel: 'FORM' }).expect(201);
    expect(att.body.status).toBe('PREPARED');
    await http().patch(`/applications/${applicationId}/attempts/${att.body.id}/presented`)
      .set('x-client-key', process.env.PLUGIN_CLIENT_KEY as string).send({}).expect(403);
    await http().post(`/applications/${applicationId}/attempts`).set('x-client-key', webKey())
      .send({ channel: 'EMAIL', gmailMessageId: 'inventado' }).expect(400);
    const unv = await http().patch(`/applications/${applicationId}/attempts/${att.body.id}/presented`)
      .set('x-client-key', webKey()).send({}).expect(200);
    expect(unv.body.status).toBe('PRESENTED_UNVERIFIED');
    const ok = await http().patch(`/applications/${applicationId}/attempts/${att.body.id}/presented`)
      .set('x-client-key', webKey()).send({ atsConfirmationMessageId: 'gm-ats-1' }).expect(200);
    expect(ok.body).toMatchObject({ status: 'PRESENTED', atsConfirmationMessageId: 'gm-ats-1' });
    const list = await http().get(`/applications/${applicationId}/attempts`).set('x-client-key', webKey()).expect(200);
    expect(list.body).toHaveLength(1);
  });

  it('does not let EMAIL attempts be marked presented by hand', async () => {
    const att = await http().post(`/applications/${applicationId}/attempts`).set('x-client-key', webKey())
      .send({ channel: 'EMAIL' }).expect(201);
    await http().patch(`/applications/${applicationId}/attempts/${att.body.id}/presented`)
      .set('x-client-key', webKey()).send({}).expect(400);
  });

  it('audits artifact and attempt creation', async () => {
    const events = await prisma.auditEvent.findMany({ where: { entityId: applicationId } });
    const actions = events.map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['application.artifact_created', 'application.attempt_created', 'application.attempt_presented']));
  });
});
