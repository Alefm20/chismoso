import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Assessment (e2e)', () => {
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
    await prisma.opportunityAssessment.deleteMany();
    await prisma.scoringConfig.deleteMany();
    await prisma.companyHiringSignal.deleteMany();
    await prisma.companyTarget.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.jobPreference.deleteMany();
    await prisma.resumeDocument.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await app.close();
  });

  it('blocks creating an assessment before a scoring config exists', async () => {
    await request(app.getHttpServer())
      .post('/assessments')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', targetId: '00000000-0000-0000-0000-000000000000' })
      .expect(404);
  });

  let v1Version: number;

  it('creates scoring config v1', async () => {
    const res = await request(app.getHttpServer())
      .post('/scoring-config')
      .set('x-client-key', webKey())
      .send({
        criteria: [
          { key: 'technology_overlap', label: 'Tecnologías', weight: 3 },
          { key: 'modality_match', label: 'Modalidad', weight: 1 },
        ],
      })
      .expect(201);
    expect(typeof res.body.version).toBe('number');
    expect(res.body.active).toBe(true);
    v1Version = res.body.version;
  });

  let reactFactId: string;

  it('builds a profile with a confirmed technology fact and preferences', async () => {
    const resume = await request(app.getHttpServer())
      .post('/profile/resume')
      .set('x-client-key', webKey())
      .attach('file', Buffer.from('%PDF fake'), { filename: 'cv.pdf', contentType: 'application/pdf' })
      .expect(201);

    const fact = await request(app.getHttpServer())
      .post('/profile/facts')
      .set('x-client-key', webKey())
      .send({
        kind: 'TECHNOLOGY',
        content: 'React',
        documentId: resume.body.id,
        origin: 'ORIGINAL_CV',
      })
      .expect(201);
    reactFactId = fact.body.id;

    await request(app.getHttpServer())
      .patch(`/profile/facts/${reactFactId}`)
      .set('x-client-key', webKey())
      .send({ decision: 'CONFIRM' })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/profile/preferences')
      .set('x-client-key', webKey())
      .send({ data: { modality: 'REMOTE' }, confirmFields: ['modality'] })
      .expect(200);
  });

  let sourceId: string;
  let opportunityId: string;

  it('ingests a job opportunity to assess', async () => {
    const source = await request(app.getHttpServer())
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'RemoteOK Assessment', path: 'PORTAL', access: 'API' })
      .expect(201);
    sourceId = source.body.id;

    const opp = await request(app.getHttpServer())
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId,
        company: { name: 'Acme Assess', domain: 'acme-assess.example' },
        title: 'Frontend Engineer',
        originalUrl: 'https://acme-assess.example/jobs/1',
        technologies: ['react', 'node'],
        modality: 'REMOTE',
      })
      .expect(201);
    opportunityId = opp.body.id;
  });

  let assessmentId: string;

  it('computes a real weighted score (1/2 tech overlap + full modality match)', async () => {
    const res = await request(app.getHttpServer())
      .post('/assessments')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', targetId: opportunityId })
      .expect(201);

    // technology_overlap = 1/2 matched ("react") * weight 3 = 1.5
    // modality_match = 1 (REMOTE==REMOTE) * weight 1 = 1
    // score = round((1.5 + 1) / 4 * 100) = 63
    expect(res.body.score).toBe(63);
    expect(res.body.disqualified).toBe(false);
    expect(res.body.factIds).toEqual([reactFactId]);
    assessmentId = res.body.id;
  });

  it('attaches an explanation without changing the score', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/assessments/${assessmentId}/explanation`)
      .set('x-client-key', webKey())
      .send({ explanation: 'Buen encaje por React; falta Node confirmado.' })
      .expect(200);
    expect(res.body.score).toBe(63);
    expect(res.body.explanation).toContain('React');
  });

  it('rejects setting the explanation twice', async () => {
    await request(app.getHttpServer())
      .patch(`/assessments/${assessmentId}/explanation`)
      .set('x-client-key', webKey())
      .send({ explanation: 'otra' })
      .expect(400);
  });

  let companyTargetId: string;

  it('creates scoring config v2 (adds company-target criteria) and marks v1 assessments stale', async () => {
    const res = await request(app.getHttpServer())
      .post('/scoring-config')
      .set('x-client-key', webKey())
      .send({
        criteria: [
          { key: 'technology_overlap', label: 'Tecnologías', weight: 3 },
          { key: 'modality_match', label: 'Modalidad', weight: 1 },
          { key: 'has_hiring_signal', label: 'Señal de contratación', weight: 2 },
          { key: 'signal_confidence', label: 'Confianza de la señal', weight: 2 },
        ],
      })
      .expect(201);
    expect(res.body.version).toBe(v1Version + 1);

    const stale = await prisma.opportunityAssessment.findUniqueOrThrow({
      where: { id: assessmentId },
    });
    expect(stale.stale).toBe(true);

    const versions = await request(app.getHttpServer())
      .get('/scoring-config/versions')
      .set('x-client-key', webKey())
      .expect(200);
    expect(versions.body).toHaveLength(2);
  });

  it('scores a company target from its hiring signals', async () => {
    const company = await request(app.getHttpServer())
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Globex Assess', domain: 'globex-assess.example' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/hiring-signals')
      .set('x-client-key', webKey())
      .send({
        companyId: company.body.id,
        type: 'GROWTH',
        url: 'https://globex-assess.example/news',
        date: new Date().toISOString(),
        excerpt: 'Contratando activamente para el área técnica',
        confidence: 'HIGH',
      })
      .expect(201);

    const target = await request(app.getHttpServer())
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ companyId: company.body.id, path: 'WEB_PROSPECTING', reason: 'Crecimiento reciente' })
      .expect(201);
    companyTargetId = target.body.id;

    const res = await request(app.getHttpServer())
      .post('/assessments')
      .set('x-client-key', webKey())
      .send({ targetType: 'COMPANY_TARGET', targetId: companyTargetId })
      .expect(201);

    // technology_overlap=0*3, modality_match=0.5*1 (sin oportunidad -> neutro),
    // has_hiring_signal=1*2, signal_confidence=1*2 (HIGH=1.0)
    // score = round((0 + 0.5 + 2 + 2) / 8 * 100) = 56
    expect(res.body.score).toBe(56);
    expect(res.body.targetType).toBe('COMPANY_TARGET');
  });
});
