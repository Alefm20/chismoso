import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { DiscoveryModule } from '../src/modules/sources/discovery.module.js';
import { DiscoveryWorkerService } from '../src/modules/sources/discovery-worker.service.js';
import { overtureCompanyConnector, OVERTURE_SOURCE_NAME } from '../src/modules/sources/connectors/companies/overture.js';

// Búsqueda de empresas en Overture desde el Centro de búsqueda. El conector
// se simula en su frontera: los tests no descargan datos de Overture.
describe('Overture (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let worker: DiscoveryWorkerService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.opportunityAssessment.deleteMany({ where: { companyTarget: { path: 'OVERTURE' } } });
    await prisma.companyTarget.deleteMany({ where: { path: 'OVERTURE' } });
    await prisma.contactChannel.deleteMany({ where: { company: { name: { endsWith: 'OVT' } } } });
    await prisma.company.deleteMany({ where: { name: { endsWith: 'OVT' } } });
    await prisma.discoveryRun.deleteMany({ where: { source: { name: OVERTURE_SOURCE_NAME } } });
    await prisma.searchDefinitionSource.deleteMany({ where: { source: { name: OVERTURE_SOURCE_NAME } } });
    await prisma.searchDefinition.deleteMany({ where: { path: 'OVERTURE' } });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    worker = app.get(DiscoveryWorkerService);
    await cleanup();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanup();
    await app.close();
  });

  it('registra Overture Maps como fuente de clientes y empleadores', async () => {
    const res = await http().get('/sources').set('x-client-key', webKey()).expect(200);
    expect(res.body.find((s: { name: string }) => s.name === OVERTURE_SOURCE_NAME)).toMatchObject({
      path: 'OVERTURE',
      purposes: ['CLIENTS', 'EMPLOYERS'],
      health: 'READY',
    });
  });

  it('una búsqueda de empleadores crea targets OVERTURE con relación EMPLOYER', async () => {
    vi.spyOn(overtureCompanyConnector, 'search').mockResolvedValue([
      {
        name: 'Agencia Web OVT',
        lat: 39.47,
        lng: -0.37,
        city: 'València',
        country: 'ES',
        website: 'https://agencia-ovt.example',
        phone: '+34 600 000 000',
        email: 'hola@agencia-ovt.example',
        category: 'Empresas IT',
      },
    ]);
    const sources = (await http().get('/sources').set('x-client-key', webKey())).body as { id: string; name: string }[];
    const overture = sources.find((s) => s.name === OVERTURE_SOURCE_NAME)!;
    const created = await http()
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({
        name: 'Empresas IT en Valencia',
        path: 'OVERTURE',
        sourceIds: [overture.id],
        terms: ['empresas-it'],
        zones: ['Valencia'],
        purpose: 'EMPLOYERS',
      })
      .expect(201);
    await http().post(`/search-definitions/${created.body.id}/runs`).set('x-client-key', webKey()).expect(201);

    await worker.processPendingRuns();

    const target = await prisma.companyTarget.findFirstOrThrow({
      where: { path: 'OVERTURE', company: { name: 'Agencia Web OVT' } },
      include: { company: true },
    });
    expect(target).toMatchObject({ relationship: 'EMPLOYER', discoveredBy: 'OVERTURE', searchDefinitionId: created.body.id });
    expect(target.company.website).toBe('https://agencia-ovt.example');
    expect(target.reason).toContain('Overture Maps');
    const run = await prisma.discoveryRun.findFirstOrThrow({ where: { searchDefinitionId: created.body.id } });
    expect(run).toMatchObject({ status: 'COMPLETED', newCount: 1 });
  });
});
