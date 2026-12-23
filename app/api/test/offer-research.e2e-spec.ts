import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { OfferResearchService } from '../src/modules/offer-research/offer-research.service.js';
import type { PageReader } from '../src/modules/sources/connectors/companies/web-scraper.js';

// B3a / DEC-106: investigación de oferta contra Postgres real. El lector web
// se sustituye: nunca se sale a internet.
describe('Offer research (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let service: OfferResearchService;
  const key = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const readPage = vi.fn<PageReader['readPage']>();
  const TAG = 'B3AR';

  async function cleanup() {
    const where = { opportunity: { company: { name: { endsWith: TAG } } } };
    const rows = await prisma.opportunityResearch.findMany({ where });
    await prisma.opportunityResearch.deleteMany({ where });
    await prisma.backgroundTask.deleteMany({ where: { id: { in: rows.map((r) => r.taskId) } } });
    await prisma.jobOpportunity.deleteMany({ where: { company: { name: { endsWith: TAG } } } });
    await prisma.company.deleteMany({ where: { name: { endsWith: TAG } } });
  }

  async function offer() {
    const company = await prisma.company.create({ data: { name: `Acme ${randomUUID().slice(0, 6)} ${TAG}`, website: 'https://acme-b3ar.example/' } });
    const source = await prisma.jobSource.findFirstOrThrow();
    return prisma.jobOpportunity.create({
      data: {
        companyId: company.id,
        sourceId: source.id,
        title: 'Backend',
        description: 'Responsabilidades\n- Construir APIs\nRequisitos\n- TypeScript',
        originalUrl: `manual:${randomUUID()}`,
      },
    });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    service = app.get(OfferResearchService);
    (service as unknown as { reader: unknown }).reader = { readPage, scrape: vi.fn() };
    await cleanup();
  });
  afterAll(async () => {
    await cleanup();
    await app.close();
  });
  beforeEach(() => readPage.mockReset());

  it('404 si la oferta no existe (POST y GET)', async () => {
    const id = randomUUID();
    await http().post(`/opportunities/${id}/research`).set('x-client-key', key()).expect(404);
    await http().get(`/opportunities/${id}/research`).set('x-client-key', key()).expect(404);
  });

  it('sin clave de cliente: 401/403', async () => {
    const o = await offer();
    const res = await http().post(`/opportunities/${o.id}/research`);
    expect([401, 403]).toContain(res.status);
  });

  it('POST encola, repetir devuelve la misma en curso; GET devuelve la última', async () => {
    const o = await offer();
    expect((await http().get(`/opportunities/${o.id}/research`).set('x-client-key', key())).status).toBe(404);
    const a = await http().post(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(201);
    expect(a.body).toMatchObject({ status: 'QUEUED', reused: false, opportunityId: o.id });
    const b = await http().post(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(201);
    expect(b.body.id).toBe(a.body.id);
    const g = await http().get(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(200);
    expect(g.body.id).toBe(a.body.id);
  });

  it('procesada: COMPLETED con resumen; POST reutiliza (reused) sin encolar; a los 31 días encola otra', async () => {
    const o = await offer();
    // La web de la empresa es de LinkedIn: no se lee y queda un aviso (sin tocar el lector).
    await prisma.company.update({ where: { id: o.companyId }, data: { website: 'https://www.linkedin.com/company/acme' } });
    const a = await http().post(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(201);
    await service.process(a.body.id);
    expect(readPage).not.toHaveBeenCalled();
    const done = await http().get(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(200);
    expect(done.body.status).toBe('COMPLETED');
    expect(done.body.result.summary.requirements).toEqual(['TypeScript']);
    expect(done.body.result.warnings.length).toBeGreaterThan(0);

    const again = await http().post(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(201);
    expect(again.body).toMatchObject({ id: a.body.id, reused: true });
    expect(await prisma.opportunityResearch.count({ where: { opportunityId: o.id } })).toBe(1);

    await prisma.opportunityResearch.update({ where: { id: a.body.id }, data: { finishedAt: new Date(Date.now() - 31 * 86_400_000) } });
    const fresh = await http().post(`/opportunities/${o.id}/research`).set('x-client-key', key()).expect(201);
    expect(fresh.body.id).not.toBe(a.body.id);
    expect(fresh.body.reused).toBe(false);
  });

  it('el plugin también puede encolar y queda auditado', async () => {
    const o = await offer();
    const res = await http().post(`/opportunities/${o.id}/research`).set('x-client-key', process.env.PLUGIN_CLIENT_KEY as string);
    expect(res.status).toBe(201);
    expect(await prisma.auditEvent.count({ where: { action: 'opportunity.research_requested', entityId: o.id } })).toBe(1);
  });
});
