import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
describe('Discovery (e2e)', () => {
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
    await prisma.jobOpportunity.deleteMany();
    await prisma.companyTarget.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.discoveryRun.deleteMany();
    await prisma.searchDefinitionSource.deleteMany();
    await prisma.searchDefinition.deleteMany();
    await prisma.company.deleteMany();
    await prisma.backgroundTask.deleteMany({ where: { type: 'discovery_run' } });
    await prisma.jobSource.deleteMany();
    await app.close();
  });

  let sourceId: string;

  it('creates a source', async () => {
    const res = await request(app.getHttpServer())
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'RemoteOK', path: 'PORTAL', access: 'API', baseUrl: 'https://remoteok.com/api' })
      .expect(201);
    sourceId = res.body.id;
  });

  let companyId: string;

  it('creates a company on first contact', async () => {
    const res = await request(app.getHttpServer())
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Acme Corp', domain: 'acme.example' })
      .expect(201);
    companyId = res.body.id;
  });

  it('reconciles the same company by domain instead of duplicating it (RULE-013)', async () => {
    const res = await request(app.getHttpServer())
      .post('/companies')
      .set('x-client-key', webKey())
      .send({ name: 'Acme Corporation (nombre distinto)', domain: 'acme.example' })
      .expect(201);
    expect(res.body.id).toBe(companyId);

    const all = await prisma.company.findMany({ where: { domain: 'acme.example' } });
    expect(all).toHaveLength(1);
  });

  it('adds a public contact channel to the company', async () => {
    const res = await request(app.getHttpServer())
      .post(`/companies/${companyId}/contacts`)
      .set('x-client-key', webKey())
      .send({ type: 'EMAIL', value: 'jobs@acme.example', role: 'Talent' })
      .expect(201);
    expect(res.body.companyId).toBe(companyId);
  });

  let opportunityId: string;

  it('ingests an opportunity, reconciling the company by domain', async () => {
    const res = await request(app.getHttpServer())
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId,
        company: { name: 'Acme Corp', domain: 'acme.example' },
        title: 'Frontend Engineer',
        originalUrl: 'https://acme.example/jobs/42',
        technologies: ['react', 'typescript'],
      })
      .expect(201);
    expect(res.body.companyId).toBe(companyId);
    expect(res.body.lifecycle).toBe('NORMALIZED');
    opportunityId = res.body.id;
  });

  it('does not duplicate the same URL for the same company', async () => {
    const res = await request(app.getHttpServer())
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({
        sourceId,
        company: { name: 'Acme Corp', domain: 'acme.example' },
        title: 'Frontend Engineer',
        originalUrl: 'https://acme.example/jobs/42',
      })
      .expect(201);
    expect(res.body.id).toBe(opportunityId);

    const all = await prisma.jobOpportunity.findMany({
      where: { companyId, originalUrl: 'https://acme.example/jobs/42' },
    });
    expect(all).toHaveLength(1);
  });

  it('marks the opportunity verified now', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/opportunities/${opportunityId}/verify`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.lifecycle).toBe('VERIFIED_ACTIVE');
  });

  it('sweeps opportunities not reverified in 7 days to OUTDATED (RULE-006)', async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await prisma.jobOpportunity.update({
      where: { id: opportunityId },
      data: { lastVerifiedAt: eightDaysAgo },
    });

    await request(app.getHttpServer())
      .post('/opportunities/sweep-stale')
      .set('x-client-key', webKey())
      .expect(201);

    const updated = await prisma.jobOpportunity.findUniqueOrThrow({
      where: { id: opportunityId },
    });
    expect(updated.lifecycle).toBe('OUTDATED');
  });

  let searchDefinitionId: string;

  it('creates a search definition linked to a source', async () => {
    const res = await request(app.getHttpServer())
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({
        name: 'Frontend remoto',
        path: 'PORTAL',
        sourceIds: [sourceId],
        terms: ['frontend', 'react'],
        zones: ['remote'],
      })
      .expect(201);
    searchDefinitionId = res.body.id;
    expect(res.body.sources).toHaveLength(1);
  });

  let runId: string;

  it('triggers a discovery run per linked source', async () => {
    const res = await request(app.getHttpServer())
      .post(`/search-definitions/${searchDefinitionId}/runs`)
      .set('x-client-key', webKey())
      .expect(201);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].sourceId).toBe(sourceId);
    runId = res.body[0].id;
  });

  it('reports results back onto the run and completes its task', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/runs/${runId}`)
      .set('x-client-key', webKey())
      .send({ newCount: 3, updatedCount: 1, duplicateCount: 0, errorCount: 0, finished: true })
      .expect(200);
    expect(res.body.newCount).toBe(3);
    expect(res.body.finishedAt).not.toBeNull();
  });

  it('lists company targets after creating one', async () => {
    await request(app.getHttpServer())
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ companyId, path: 'GOOGLE_MAPS', reason: 'Oficina local visible en Maps' })
      .expect(201);

    const res = await request(app.getHttpServer())
      .get('/company-targets')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.items.some((t: { companyId: string }) => t.companyId === companyId)).toBe(true);
  });
});
