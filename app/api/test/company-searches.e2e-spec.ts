import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { DiscoveryModule } from '../src/modules/sources/discovery.module.js';
import { DiscoveryWorkerService } from '../src/modules/sources/discovery-worker.service.js';

// Integración contra Postgres real (DEC-028). Slice S2 (DEC-042): búsqueda
// de empresas OSM lanzada por la persona. OSM se mockea en la frontera HTTP
// (fetch): los tests nunca llaman a Nominatim/Overpass de verdad.
describe('Company searches OSM (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let worker: DiscoveryWorkerService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const osmFetch = vi.fn(async (url: string | URL | Request) => {
    if ((url as string).includes('nominatim')) {
      return json([{ boundingbox: ['39.4', '39.5', '-0.4', '-0.3'], address: { city: 'València', country: 'España' } }]);
    }
    return json({
      elements: [
        {
          type: 'node',
          id: 9001,
          lat: 39.47,
          lon: -0.37,
          tags: { name: 'Casa Pepe S2', amenity: 'restaurant', website: 'https://casapepe-s2.example', email: 'hola@casapepe-s2.example' },
        },
        { type: 'way', id: 9002, center: { lat: 39.48, lon: -0.36 }, tags: { name: 'Bar Luna S2', amenity: 'restaurant' } },
      ],
    });
  });

  async function cleanup() {
    await prisma.opportunityAssessment.deleteMany({ where: { companyTargetId: { not: null } } });
    await prisma.contactChannel.deleteMany({ where: { company: { osmId: { not: null } } } });
    await prisma.contactChannel.deleteMany({ where: { company: { name: { endsWith: 'S2R' } } } });
    await prisma.companyTarget.deleteMany({
      where: { OR: [{ path: 'OSM' }, { company: { name: { endsWith: 'S2R' } } }] },
    });
    await prisma.company.deleteMany({ where: { OR: [{ osmId: { not: null } }, { name: { endsWith: 'S2R' } }] } });
    await prisma.discoveryRun.deleteMany({ where: { searchDefinition: { path: 'OSM' } } });
    await prisma.searchDefinitionSource.deleteMany({ where: { searchDefinition: { path: 'OSM' } } });
    await prisma.searchDefinition.deleteMany({ where: { path: 'OSM' } });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, DiscoveryModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    worker = app.get(DiscoveryWorkerService);
    await cleanup();
    vi.spyOn(globalThis, 'fetch').mockImplementation(osmFetch as typeof fetch);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await cleanup();
    await app.close();
  });

  it('expone el catálogo de categorías', async () => {
    const res = await http().get('/company-searches/categories').set('x-client-key', webKey()).expect(200);
    expect(res.body).toContainEqual({ key: 'restaurantes', label: 'Restaurantes' });
  });

  it('rechaza categorías fuera del catálogo', async () => {
    await http()
      .post('/company-searches')
      .set('x-client-key', webKey())
      .send({ categories: ['naves-espaciales'], zone: 'Valencia' })
      .expect(400);
  });

  let runId: string;

  it('lanza la búsqueda: crea SearchDefinition OSM + run pendiente, sin llamar aún a OSM', async () => {
    const res = await http()
      .post('/company-searches')
      .set('x-client-key', webKey())
      .send({ categories: ['restaurantes'], zone: 'Valencia', limit: 10 })
      .expect(201);
    runId = res.body.id;
    expect(res.body.status).toBe('RUNNING');
    expect(res.body.searchDefinition).toMatchObject({ path: 'OSM', terms: ['restaurantes'], zones: ['Valencia'] });
    expect(osmFetch).not.toHaveBeenCalled();
  });

  it('el worker procesa el run y crea CompanyTargets OSM con ubicación y relación CLIENT', async () => {
    await worker.processPendingRuns();

    const run = await http().get(`/company-searches/runs/${runId}`).set('x-client-key', webKey()).expect(200);
    expect(run.body).toMatchObject({ status: 'COMPLETED', newCount: 2, errorCount: 0 });

    const list = await http()
      .get('/company-targets')
      .query({ discoveredBy: 'OSM', sort: 'name' })
      .set('x-client-key', webKey())
      .expect(200);
    expect(list.body.total).toBe(2);
    const [bar, casa] = list.body.items;
    expect(bar).toMatchObject({ path: 'OSM', discoveredBy: 'OSM', relationship: 'CLIENT' });
    expect(bar.searchDefinitionId).toBe(run.body.searchDefinitionId);
    expect(bar.company).toMatchObject({ name: 'Bar Luna S2', osmId: 'way/9002', lat: 39.48, lng: -0.36, city: 'València' });
    expect(casa.company).toMatchObject({ domain: 'casapepe-s2.example', industry: 'Restaurantes' });
    expect(casa.company.contacts).toContainEqual(expect.objectContaining({ type: 'EMAIL', value: 'hola@casapepe-s2.example' }));
  });

  it('una segunda búsqueda sobre la misma zona no duplica empresas ni targets (RULE-013)', async () => {
    const res = await http()
      .post('/company-searches')
      .set('x-client-key', webKey())
      .send({ categories: ['restaurantes'], zone: 'Valencia', relationship: 'BOTH' })
      .expect(201);
    await worker.processPendingRuns();
    const run = await http().get(`/company-searches/runs/${res.body.id}`).set('x-client-key', webKey()).expect(200);
    expect(run.body).toMatchObject({ status: 'COMPLETED', newCount: 0, duplicateCount: 2 });
    expect(await prisma.company.count({ where: { osmId: { in: ['node/9001', 'way/9002'] } } })).toBe(2);
  });

  it('un fallo de OSM (429) cierra el run como FAILED con el error', async () => {
    osmFetch.mockImplementationOnce(async () => new Response('', { status: 429 }));
    const res = await http()
      .post('/company-searches')
      .set('x-client-key', webKey())
      .send({ categories: ['hoteles'], zone: 'Madrid' })
      .expect(201);
    await worker.processPendingRuns();
    const run = await http().get(`/company-searches/runs/${res.body.id}`).set('x-client-key', webKey()).expect(200);
    expect(run.body.status).toBe('FAILED');
    expect(run.body.errors.message).toMatch(/429/);
  });

  // Revisión S2 (RULE-013): una empresa ya conocida por otra vía (alta
  // manual) se reconcilia por dominio o por nombre+ubicación normalizados
  // (sin tildes), y el nodo + way OSM del mismo negocio no se duplican.
  it('reconcilia con empresas preexistentes de otra vía y puntúa los targets nuevos', async () => {
    const hadConfig = await prisma.scoringConfig.findFirst({ where: { active: true } });
    if (!hadConfig) {
      await http()
        .post('/scoring-config')
        .set('x-client-key', webKey())
        .send({ criteria: [{ key: 'hiring_signals', label: 'Señales', weight: 1 }] })
        .expect(201);
    }
    const horno = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ company: { name: 'Horno Sol S2R', domain: 'hornosol-s2r.example' } })
      .expect(201);
    const cafe = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ company: { name: 'Café Ñandú S2R', city: 'Valencia' } })
      .expect(201);

    osmFetch
      .mockImplementationOnce(async () =>
        json([{ boundingbox: ['39.4', '39.5', '-0.4', '-0.3'], address: { city: 'València', country: 'España' } }]),
      )
      .mockImplementationOnce(async () =>
        json({
          elements: [
            { type: 'node', id: 9101, lat: 39.4, lon: -0.3, tags: { name: 'Horno del Sol', shop: 'bakery', website: 'https://www.hornosol-s2r.example' } },
            { type: 'way', id: 9102, center: { lat: 39.41, lon: -0.31 }, tags: { name: 'Cafe Nandu S2R', amenity: 'cafe' } },
            { type: 'node', id: 9103, lat: 39.41, lon: -0.31, tags: { name: 'Cafe  Nandu S2R', amenity: 'cafe' } },
          ],
        }),
      );
    const res = await http()
      .post('/company-searches')
      .set('x-client-key', webKey())
      .send({ categories: ['restaurantes'], zone: 'Ruzafa' })
      .expect(201);
    await worker.processPendingRuns();
    const run = await http().get(`/company-searches/runs/${res.body.id}`).set('x-client-key', webKey()).expect(200);
    expect(run.body).toMatchObject({ status: 'COMPLETED', newCount: 2, duplicateCount: 1 });

    expect(await prisma.company.count({ where: { domain: 'hornosol-s2r.example' } })).toBe(1);
    expect(await prisma.company.count({ where: { name: { contains: 'Nandu', mode: 'insensitive' } } })).toBe(0);
    const osmTargets = await prisma.companyTarget.findMany({
      where: { path: 'OSM', companyId: { in: [horno.body.companyId, cafe.body.companyId] } },
      include: { assessments: true },
    });
    expect(osmTargets).toHaveLength(2);
    for (const t of osmTargets) {
      expect(t.assessments).toHaveLength(1);
      expect(typeof t.fitScore).toBe('number');
    }

    if (!hadConfig) {
      await prisma.opportunityAssessment.deleteMany({ where: { companyTargetId: { not: null } } });
      await prisma.scoringConfig.deleteMany();
    }
  });
});
