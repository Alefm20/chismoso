import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Centro de búsqueda: activadores por búsqueda y por fuente. Toda vía de
// lanzamiento (dashboard, agente, programado) pasa por estas reglas.
describe('Search triggers (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.companyTarget.deleteMany();
    await prisma.discoveryRun.deleteMany();
    await prisma.searchDefinitionSource.deleteMany();
    await prisma.searchDefinition.deleteMany();
    await prisma.backgroundTask.deleteMany({ where: { type: 'discovery_run' } });
    await prisma.jobSource.deleteMany();
    await app.close();
  });

  let portalId: string; // RemoteOK: tiene conector, admite SCHEDULED
  let noConnectorId: string; // portal sin conector
  let mapsId: string; // GOOGLE_MAPS: no admite SCHEDULED

  it('creates sources with allowedTriggers derived from path and access', async () => {
    const portal = await http()
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'RemoteOK', path: 'PORTAL', access: 'API' })
      .expect(201);
    portalId = portal.body.id;
    expect(portal.body.allowedTriggers).toEqual(['MANUAL', 'AGENT', 'SCHEDULED']);
    expect(portal.body.executor).toBe('WORKER');

    const other = await http()
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'Portal sin conector', path: 'PORTAL', access: 'FEED' })
      .expect(201);
    noConnectorId = other.body.id;

    const maps = await http()
      .post('/sources')
      .set('x-client-key', webKey())
      .send({ name: 'Mapas prueba', path: 'GOOGLE_MAPS', access: 'API' })
      .expect(201);
    mapsId = maps.body.id;
    expect(maps.body.allowedTriggers).toEqual(['MANUAL', 'AGENT']);
    // El objetivo también se deriva de la vía.
    expect(portal.body.purposes).toEqual(['JOBS']);
    expect(maps.body.purposes).toEqual(['CLIENTS', 'EMPLOYERS']);
  });

  it('rechaza una búsqueda cuyo objetivo no cubren sus fuentes', async () => {
    const res = await http()
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({ name: 'Clientes en portal', path: 'PORTAL', sourceIds: [portalId], purpose: 'CLIENTS' })
      .expect(409);
    expect(res.body.message).toMatch(/RemoteOK/);
  });

  it('guarda el objetivo de la búsqueda', async () => {
    const res = await http()
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({ name: 'Trabajo remoto', path: 'PORTAL', sourceIds: [portalId], purpose: 'JOBS' })
      .expect(201);
    expect(res.body.purpose).toBe('JOBS');
    await prisma.searchDefinitionSource.deleteMany({ where: { searchDefinitionId: res.body.id } });
    await prisma.searchDefinition.delete({ where: { id: res.body.id } });
  });

  it('rejects SCHEDULED on a search whose sources do not allow it', async () => {
    await http()
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({
        name: 'Mezcla',
        path: 'PORTAL',
        sourceIds: [portalId, mapsId],
        triggers: ['MANUAL', 'SCHEDULED'],
        frequency: 'DAILY',
      })
      .expect(409);
  });

  it('rejects SCHEDULED without a frequency', async () => {
    await http()
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({ name: 'Sin frecuencia', path: 'PORTAL', sourceIds: [portalId], triggers: ['SCHEDULED'] })
      .expect(400);
  });

  let definitionId: string;

  it('creates a scheduled search and computes nextRunAt', async () => {
    const res = await http()
      .post('/search-definitions')
      .set('x-client-key', webKey())
      .send({
        name: 'TS remoto',
        path: 'PORTAL',
        sourceIds: [portalId, noConnectorId],
        terms: ['typescript'],
        triggers: ['MANUAL', 'SCHEDULED'],
        frequency: 'DAILY',
      })
      .expect(201);
    definitionId = res.body.id;
    expect(res.body.triggers).toEqual(['MANUAL', 'SCHEDULED']);
    expect(res.body.nextRunAt).not.toBeNull();
  });

  it('rejects a trigger not enabled on the search (AGENT)', async () => {
    const res = await http()
      .post(`/search-definitions/${definitionId}/runs`)
      .set('x-client-key', webKey())
      .send({ trigger: 'AGENT' })
      .expect(409);
    expect(res.body.message).toMatch(/AGENT/);
  });

  it('launches MANUAL: records trigger, and closes runs of sources without connector', async () => {
    const res = await http()
      .post(`/search-definitions/${definitionId}/runs`)
      .set('x-client-key', webKey())
      .send({ trigger: 'MANUAL' })
      .expect(201);
    expect(res.body).toHaveLength(2);
    const bySource = Object.fromEntries(
      res.body.map((r: { sourceId: string }) => [r.sourceId, r]),
    ) as Record<string, { trigger: string; status: string; finishedAt: string | null }>;
    expect(bySource[portalId].trigger).toBe('MANUAL');
    expect(bySource[portalId].status).toBe('RUNNING');
    expect(bySource[noConnectorId].status).toBe('NO_CONNECTOR');
    expect(bySource[noConnectorId].finishedAt).not.toBeNull();
  });

  it('defaults to MANUAL when no body is sent (compatible with old clients)', async () => {
    const res = await http()
      .post(`/search-definitions/${definitionId}/runs`)
      .set('x-client-key', webKey())
      .expect(201);
    expect(res.body[0].trigger).toBe('MANUAL');
  });

  it('lists runs with their source name, newest first', async () => {
    const res = await http()
      .get(`/search-definitions/${definitionId}/runs`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body[0].source.name).toBeDefined();
  });

  it('lists searches with lastRun and lastRunAt', async () => {
    const res = await http().get('/search-definitions').set('x-client-key', webKey()).expect(200);
    const def = res.body.find((d: { id: string }) => d.id === definitionId);
    expect(def.lastRunAt).not.toBeNull();
    expect(def.lastRun.trigger).toBe('MANUAL');
  });

  it('rejects launching when a source is disabled', async () => {
    await http()
      .patch(`/sources/${noConnectorId}`)
      .set('x-client-key', webKey())
      .send({ enabled: false })
      .expect(200);
    const res = await http()
      .post(`/search-definitions/${definitionId}/runs`)
      .set('x-client-key', webKey())
      .send({ trigger: 'MANUAL' })
      .expect(409);
    expect(res.body.message).toMatch(/Portal sin conector/);
  });

  it('rejects launching an inactive search', async () => {
    await http()
      .patch(`/search-definitions/${definitionId}`)
      .set('x-client-key', webKey())
      .send({ active: false })
      .expect(200);
    await http()
      .post(`/search-definitions/${definitionId}/runs`)
      .set('x-client-key', webKey())
      .send({ trigger: 'MANUAL' })
      .expect(409);
  });

  it('returns 404 for unknown searches on update and launch', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    await http().patch(`/search-definitions/${missing}`).set('x-client-key', webKey()).send({ active: true }).expect(404);
    await http().post(`/search-definitions/${missing}/runs`).set('x-client-key', webKey()).expect(404);
  });

  it('sets run status when results are reported', async () => {
    await http()
      .patch(`/search-definitions/${definitionId}`)
      .set('x-client-key', webKey())
      .send({ active: true })
      .expect(200);
    await http().patch(`/sources/${noConnectorId}`).set('x-client-key', webKey()).send({ enabled: true }).expect(200);
    const [run] = (
      await http()
        .post(`/search-definitions/${definitionId}/runs`)
        .set('x-client-key', webKey())
        .send({ trigger: 'MANUAL' })
        .expect(201)
    ).body.filter((r: { sourceId: string }) => r.sourceId === portalId);
    const res = await http()
      .patch(`/runs/${run.id}`)
      .set('x-client-key', webKey())
      .send({ errorCount: 1, errors: { message: 'boom' }, finished: true })
      .expect(200);
    expect(res.body.status).toBe('FAILED');
    const source = await prisma.jobSource.findUniqueOrThrow({ where: { id: portalId } });
    expect(source.lastError).toBe('boom');
    expect(source.lastCheckedAt).not.toBeNull();
  });
});
