import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { CompanyEnrichmentService } from '../src/modules/company-enrichment/company-enrichment.service.js';
import type { ScrapeResult, WebScraper } from '../src/modules/sources/connectors/companies/web-scraper.js';

// Integración contra Postgres real (DEC-028). Revisión de S3 (DEC-042):
// enriquecimientos colgados (stale), reclamo atómico y lote con ids
// inexistentes. El scraper se sustituye: nunca se sale a internet.
describe('Company enrichment (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let service: CompanyEnrichmentService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  const emptyScrape: ScrapeResult = {
    pagesVisited: ['https://s3r.example/'],
    blockedByRobots: [],
    errors: [],
    technologies: [],
    emails: [],
    phones: [],
    careers: [],
    atsBoards: [],
  };
  const scrape = vi.fn<WebScraper['scrape']>(
    () => new Promise((resolve) => setTimeout(() => resolve(emptyScrape), 50)),
  );

  async function cleanup() {
    const where = { company: { name: { endsWith: 'S3R' } } };
    const enrichments = await prisma.companyEnrichment.findMany({ where });
    await prisma.companyEnrichment.deleteMany({ where });
    await prisma.backgroundTask.deleteMany({ where: { id: { in: enrichments.map((e) => e.taskId) } } });
    await prisma.opportunityAssessment.deleteMany({ where: { companyTarget: where } });
    await prisma.companyTarget.deleteMany({ where });
    await prisma.contactChannel.deleteMany({ where: { company: { name: { endsWith: 'S3R' } } } });
    await prisma.company.deleteMany({ where: { name: { endsWith: 'S3R' } } });
  }

  async function company(name: string) {
    return prisma.company.create({ data: { name: `${name} S3R`, website: 'https://s3r.example/' } });
  }

  async function staleEnrichment(companyId: string, status: 'QUEUED' | 'RUNNING', minutesAgo: number) {
    const task = await prisma.backgroundTask.create({
      data: {
        type: 'company_enrichment',
        idempotencyKey: `s3r:${randomUUID()}`,
        executor: 'SYSTEM',
        status,
        startedAt: status === 'RUNNING' ? new Date(Date.now() - minutesAgo * 60_000) : null,
      },
    });
    return prisma.companyEnrichment.create({
      data: { companyId, taskId: task.id, status, createdAt: new Date(Date.now() - minutesAgo * 60_000) },
    });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    service = app.get(CompanyEnrichmentService);
    (service as unknown as { scraper: WebScraper }).scraper = { scrape };
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  beforeEach(() => scrape.mockClear());

  it('enqueue marca como FAILED un enriquecimiento RUNNING colgado y crea uno nuevo', async () => {
    const c = await company('Colgada');
    const stale = await staleEnrichment(c.id, 'RUNNING', 20);

    const res = await http().post(`/companies/${c.id}/enrich`).set('x-client-key', webKey()).expect(201);
    expect(res.body.id).not.toBe(stale.id);
    expect(res.body.status).toBe('QUEUED');

    const after = await prisma.companyEnrichment.findUniqueOrThrow({ where: { id: stale.id }, include: { task: true } });
    expect(after.status).toBe('FAILED');
    expect(after.error).toMatch(/stale/);
    expect(after.task.status).toBe('FAILED');
  });

  it('enqueue devuelve el pendiente reciente en vez de duplicar', async () => {
    const c = await company('Reciente');
    const first = await http().post(`/companies/${c.id}/enrich`).set('x-client-key', webKey()).expect(201);
    const second = await http().post(`/companies/${c.id}/enrich`).set('x-client-key', webKey()).expect(201);
    expect(second.body.id).toBe(first.body.id);
  });

  it('los QUEUED antiguos no caducan: el worker los procesa', async () => {
    const c = await company('Cola vieja');
    await prisma.company.update({ where: { id: c.id }, data: { website: 'https://vieja-s3r.example/' } });
    const old = await staleEnrichment(c.id, 'QUEUED', 30);
    await service.processPending();
    const after = await prisma.companyEnrichment.findUniqueOrThrow({ where: { id: old.id } });
    expect(after.status).not.toBe('QUEUED');
    expect(after.error ?? '').not.toMatch(/stale/);
    expect(scrape).toHaveBeenCalledWith('https://vieja-s3r.example/');
  });

  it('reclama de forma atómica: dos workers a la vez procesan cada enriquecimiento una sola vez', async () => {
    const c = await company('Concurrente');
    const queued = await service.enqueue(c.id, 'web');
    await Promise.all([service.process(queued.id), service.process(queued.id)]);
    expect(scrape).toHaveBeenCalledTimes(1);
    const after = await prisma.companyEnrichment.findUniqueOrThrow({ where: { id: queued.id } });
    expect(after.status).toBe('COMPLETED');
  });

  it('POST /company-targets/enrich lista los ids inexistentes en skipped', async () => {
    const c = await company('Lote');
    const target = await prisma.companyTarget.create({ data: { companyId: c.id, path: 'WEB_PROSPECTING' } });
    const missing = randomUUID();
    const res = await http()
      .post('/company-targets/enrich')
      .set('x-client-key', webKey())
      .send({ targetIds: [target.id, missing] })
      .expect(201);
    expect(res.body.queued).toHaveLength(1);
    expect(res.body.skipped).toEqual([{ targetId: missing, reason: 'no existe' }]);
  });

  it('guarda en la empresa los tableros ATS detectados en su web', async () => {
    const c = await company('ATS');
    scrape.mockResolvedValueOnce({ ...emptyScrape, atsBoards: [{ provider: 'GREENHOUSE', token: 'acme' }] });
    const queued = await service.enqueue(c.id, 'web');
    await service.process(queued.id);
    const after = await prisma.company.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.atsBoards).toEqual([{ provider: 'GREENHOUSE', token: 'acme' }]);
  });

  it('R1: el SCRAPER renormaliza el desglose guardado al añadir contactos y deriva la certeza en su transacción', async () => {
    const c = await company('Rescore');
    const t = await prisma.companyTarget.create({
      data: {
        companyId: c.id,
        path: 'MANUAL',
        scoreBreakdown: { services: 10, need: 10, economic: 5, contact: 0, external: 0, location: 5 },
        fitScore: 30,
        scoreRationale: { contact: { reason: 'x', evidenceUrls: [], serverReason: 'y', modelValue: 9 } },
      },
    });
    scrape.mockResolvedValueOnce({ ...emptyScrape, emails: [{ value: 'hola@s3r.example', sourceUrl: 'https://s3r.example/contacto' }] });
    const queued = await service.enqueue(c.id, 'web');
    await service.process(queued.id);
    const after = await prisma.companyTarget.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.scoreBreakdown).toMatchObject({ contact: 10 });
    expect(after.fitScore).toBe(40);
  });
});
