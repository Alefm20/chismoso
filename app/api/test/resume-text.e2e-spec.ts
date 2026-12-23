import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { pdfWithText } from './helpers/minimal-pdf.js';

describe('GET /profile/resume/:id/text (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storageDir: string;
  const web = () => process.env.WEB_CLIENT_KEY as string;
  const plugin = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.auditEvent.deleteMany({ where: { entityType: 'ResumeDocument' } });
    await prisma.professionalFact.deleteMany();
    await prisma.jobPreference.deleteMany();
    await prisma.resumeDocument.deleteMany();
    await prisma.candidateProfile.deleteMany();
  }

  async function upload(buf: Buffer, contentType = 'application/pdf', filename = 'cv.pdf') {
    const res = await http().post('/profile/resume').set('x-client-key', web()).attach('file', buf, { filename, contentType }).expect(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    storageDir = mkdtempSync(join(tmpdir(), 'findwork-resumes-'));
    process.env.RESUME_STORAGE_DIR = storageDir;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    rmSync(storageDir, { recursive: true, force: true });
    delete process.env.RESUME_STORAGE_DIR;
  });

  it('devuelve el texto de un PDF (también con la clave del agente)', async () => {
    const id = await upload(pdfWithText('Desarrollador backend NestJS cinco anos'));
    const res = await http().get(`/profile/resume/${id}/text`).set('x-client-key', plugin()).expect(200);
    expect(res.body).toMatchObject({ resumeId: id, version: 1, format: 'pdf', readable: true, pages: 1, truncated: false, reason: null });
    expect(res.body.text).toContain('Desarrollador backend NestJS cinco anos');
    expect(res.body.totalChars).toBe(res.body.text.length);
  });

  it('recorta al tope pedido e indica cuánto había', async () => {
    const id = await upload(pdfWithText(Array.from({ length: 60 }, () => 'palabra '.repeat(6)).join('\n')));
    const res = await http().get(`/profile/resume/${id}/text?maxChars=500`).set('x-client-key', plugin()).expect(200);
    expect(res.body.truncated).toBe(true);
    expect(res.body.text).toHaveLength(500);
    expect(res.body.totalChars).toBeGreaterThan(500);
  });

  it('un PDF sin capa de texto no falla: explica por qué', async () => {
    const id = await upload(pdfWithText(''));
    const res = await http().get(`/profile/resume/${id}/text`).set('x-client-key', plugin()).expect(200);
    expect(res.body).toMatchObject({ readable: false, text: null });
    expect(res.body.reason).toMatch(/no text layer/);
  });

  it('un PDF corrupto no falla: explica por qué', async () => {
    const id = await upload(Buffer.from('%PDF-1.4 esto no es un pdf'));
    const res = await http().get(`/profile/resume/${id}/text`).set('x-client-key', plugin()).expect(200);
    expect(res.body).toMatchObject({ readable: false, text: null });
    expect(res.body.reason).toMatch(/could not be parsed/);
  });

  it('un formato que no es PDF se explica, no falla', async () => {
    const id = await upload(
      Buffer.from('PK fake docx'),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'cv.docx',
    );
    const res = await http().get(`/profile/resume/${id}/text`).set('x-client-key', plugin()).expect(200);
    expect(res.body).toMatchObject({ readable: false, format: 'docx', text: null });
    expect(res.body.reason).toMatch(/PDF only/);
  });

  it('valida maxChars y responde 404 si el CV no existe', async () => {
    const id = await upload(pdfWithText('hola'));
    await http().get(`/profile/resume/${id}/text?maxChars=10`).set('x-client-key', plugin()).expect(400);
    await http().get(`/profile/resume/${id}/text?maxChars=99999`).set('x-client-key', plugin()).expect(400);
    await http().get('/profile/resume/00000000-0000-4000-8000-000000000000/text').set('x-client-key', plugin()).expect(404);
  });
});
