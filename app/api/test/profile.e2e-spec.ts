import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Profile (e2e)', () => {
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
    // Limpia en orden de dependencias.
    await prisma.candidateSkill.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.jobPreference.deleteMany();
    await prisma.resumeDocument.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await app.close();
  });

  it('blocks setting preferences before any resume exists', async () => {
    await request(app.getHttpServer())
      .patch('/profile/preferences')
      .set('x-client-key', webKey())
      .send({ data: { positions: ['frontend'] }, confirmFields: [] })
      .expect(409);
  });

  let resumeId: string;

  it('uploads a resume as a new version', async () => {
    const res = await request(app.getHttpServer())
      .post('/profile/resume')
      .set('x-client-key', webKey())
      .attach('file', Buffer.from('%PDF-1.4 fake cv'), {
        filename: 'cv.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(res.body.version).toBe(1);
    expect(res.body.fileHash).toBeDefined();
    resumeId = res.body.id;
  });

  it('downloads the uploaded resume file back', async () => {
    const res = await request(app.getHttpServer())
      .get(`/profile/resume/${resumeId}/file`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(Buffer.from(res.body).toString()).toContain('fake cv');
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('attachment');
  });

  it('serves the file inline when asked', async () => {
    const res = await request(app.getHttpServer())
      .get(`/profile/resume/${resumeId}/file?disposition=inline`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.headers['content-disposition']).toContain('inline');
  });

  let factId: string;

  it('creates a professional fact pending review', async () => {
    const res = await request(app.getHttpServer())
      .post('/profile/facts')
      .set('x-client-key', webKey())
      .send({
        kind: 'TECHNOLOGY',
        content: 'TypeScript',
        documentId: resumeId,
        sourceQuote: 'Experiencia con TypeScript',
        origin: 'ORIGINAL_CV',
      })
      .expect(201);

    expect(res.body.status).toBe('PENDING_REVIEW');
    factId = res.body.id;
  });

  it('lists facts filtered by status', async () => {
    const res = await request(app.getHttpServer())
      .get('/profile/facts?status=PENDING_REVIEW')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.some((f: { id: string }) => f.id === factId)).toBe(true);
  });

  it('confirms a fact', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/profile/facts/${factId}`)
      .set('x-client-key', webKey())
      .send({ decision: 'CONFIRM' })
      .expect(200);
    expect(res.body.status).toBe('CONFIRMED');
  });

  it('sets preferences now that a resume exists', async () => {
    const res = await request(app.getHttpServer())
      .patch('/profile/preferences')
      .set('x-client-key', webKey())
      .send({
        data: { positions: ['frontend'], modality: 'REMOTE' },
        confirmFields: ['positions', 'modality'],
      })
      .expect(200);

    expect(res.body.confirmedFields).toEqual(
      expect.arrayContaining(['positions', 'modality']),
    );
  });

  let technologyId: string;

  it('lists the seeded technology catalog', async () => {
    const res = await request(app.getHttpServer())
      .get('/profile/technologies')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.length).toBeGreaterThan(0);
    const react = res.body.find((t: { name: string }) => t.name === 'React');
    expect(react).toBeDefined();
    expect(react.category).toBe('FRONTEND');
    technologyId = react.id;
  });

  it('adds a new technology to the catalog, idempotently', async () => {
    const res = await request(app.getHttpServer())
      .post('/profile/technologies')
      .set('x-client-key', webKey())
      .send({ category: 'FRONTEND', name: 'Qwik' })
      .expect(201);
    expect(res.body.name).toBe('Qwik');

    const again = await request(app.getHttpServer())
      .post('/profile/technologies')
      .set('x-client-key', webKey())
      .send({ category: 'FRONTEND', name: 'Qwik' })
      .expect(201);
    expect(again.body.id).toBe(res.body.id);
  });

  it('returns no suggestions for a resume that is not a valid PDF', async () => {
    const res = await request(app.getHttpServer())
      .get('/profile/skills/suggestions')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body).toEqual([]);
  });

  it('sets the candidate skill selection', async () => {
    const res = await request(app.getHttpServer())
      .put('/profile/skills')
      .set('x-client-key', webKey())
      .send({ technologyIds: [technologyId] })
      .expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].technology.name).toBe('React');
  });

  it('replaces the skill selection on a second set', async () => {
    const res = await request(app.getHttpServer())
      .put('/profile/skills')
      .set('x-client-key', webKey())
      .send({ technologyIds: [] })
      .expect(200);
    expect(res.body).toEqual([]);
  });

  it('corrects a fact regardless of its current status', async () => {
    const confirmed = await request(app.getHttpServer())
      .post('/profile/facts')
      .set('x-client-key', webKey())
      .send({ kind: 'SKILL', content: 'Rust', origin: 'CORRECTED_USER' })
      .expect(201);
    await request(app.getHttpServer())
      .patch(`/profile/facts/${confirmed.body.id}`)
      .set('x-client-key', webKey())
      .send({ decision: 'CONFIRM' })
      .expect(200);

    const res = await request(app.getHttpServer())
      .patch(`/profile/facts/${confirmed.body.id}`)
      .set('x-client-key', webKey())
      .send({ decision: 'CORRECT', content: 'Rust (edited)' })
      .expect(200);
    expect(res.body.status).toBe('CORRECTED');
    expect(res.body.content).toBe('Rust (edited)');
  });

  it('deletes a fact', async () => {
    const created = await request(app.getHttpServer())
      .post('/profile/facts')
      .set('x-client-key', webKey())
      .send({ kind: 'SKILL', content: 'Disposable fact', origin: 'CORRECTED_USER' })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/profile/facts/${created.body.id}`)
      .set('x-client-key', webKey())
      .expect(200);

    const remaining = await request(app.getHttpServer())
      .get('/profile/facts')
      .set('x-client-key', webKey())
      .expect(200);
    expect(remaining.body.find((f: { id: string }) => f.id === created.body.id)).toBeUndefined();
  });

  it('deletes a resume version and leaves the citing fact with no document', async () => {
    await request(app.getHttpServer())
      .delete(`/profile/resume/${resumeId}`)
      .set('x-client-key', webKey())
      .expect(200);

    await request(app.getHttpServer())
      .get(`/profile/resume/${resumeId}/file`)
      .set('x-client-key', webKey())
      .expect(404);

    const fact = await request(app.getHttpServer())
      .get(`/profile/facts?status=CONFIRMED`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(fact.body.find((f: { id: string }) => f.id === factId)).toBeDefined();
  });

  it('rejects requests from an unknown client key', async () => {
    await request(app.getHttpServer())
      .get('/profile/facts')
      .set('x-client-key', 'not-a-real-key')
      .expect(401);
  });
});
