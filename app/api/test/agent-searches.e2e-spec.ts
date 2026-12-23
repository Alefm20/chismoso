import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { WEB_AGENT_SOURCE_NAME } from '../src/modules/sources/builtin-sources.js';

// La búsqueda web del agente pasa por el Centro de búsqueda: fuente
// «Web (agente)» (executor AGENT, solo activador AGENT), búsqueda + run
// que el agente abre antes de buscar y cierra al terminar.
describe('Agent web searches (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.companyTarget.deleteMany({ where: { searchDefinition: { path: 'WEB_PROSPECTING' } } });
    await prisma.company.deleteMany({ where: { name: { endsWith: 'AGW' } } });
    await prisma.discoveryRun.deleteMany({ where: { source: { name: WEB_AGENT_SOURCE_NAME } } });
    await prisma.searchDefinitionSource.deleteMany({ where: { source: { name: WEB_AGENT_SOURCE_NAME } } });
    await prisma.searchDefinition.deleteMany({ where: { path: 'WEB_PROSPECTING', sources: { none: {} } } });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();
  });

  afterAll(async () => {
    await cleanup();
    await prisma.jobSource.update({ where: { name: WEB_AGENT_SOURCE_NAME }, data: { enabled: true } });
    await app.close();
  });

  it('registra la fuente «Web (agente)» en el catálogo al arrancar', async () => {
    const res = await http().get('/sources').set('x-client-key', webKey()).expect(200);
    const source = res.body.find((s: { name: string }) => s.name === WEB_AGENT_SOURCE_NAME);
    expect(source).toMatchObject({ executor: 'AGENT', allowedTriggers: ['AGENT'], path: 'WEB_PROSPECTING' });
  });

  let runId: string;
  let searchDefinitionId: string;

  it('el agente abre una búsqueda web: crea búsqueda + run AGENT en curso', async () => {
    const res = await http()
      .post('/agent-searches')
      .set('x-client-key', pluginKey())
      .send({ terms: ['react'], zones: ['valencia'], technologies: ['react'], relationship: 'EMPLOYER' })
      .expect(201);
    runId = res.body.runId;
    searchDefinitionId = res.body.searchDefinitionId;
    const run = await prisma.discoveryRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({ trigger: 'AGENT', status: 'RUNNING', finishedAt: null });
  });

  it('el worker no toca los runs de fuentes del agente', async () => {
    const pending = await prisma.discoveryRun.findMany({
      where: { finishedAt: null, status: 'RUNNING', source: { executor: 'WORKER' } },
    });
    expect(pending.some((r) => r.id === runId)).toBe(false);
  });

  it('lo que guarda el agente queda vinculado a la búsqueda', async () => {
    const company = await http()
      .post('/companies')
      .set('x-client-key', pluginKey())
      .send({ name: 'Acme AGW', domain: 'acme-agw.example' })
      .expect(201);
    const target = await http()
      .post('/company-targets')
      .set('x-client-key', pluginKey())
      .send({ companyId: company.body.id, path: 'WEB_PROSPECTING', searchDefinitionId, reason: 'stack react' })
      .expect(201);
    expect(target.body.searchDefinitionId).toBe(searchDefinitionId);
  });

  it('el agente cierra la búsqueda con sus contadores', async () => {
    const res = await http()
      .patch(`/runs/${runId}`)
      .set('x-client-key', pluginKey())
      .send({ newCount: 1, finished: true })
      .expect(200);
    expect(res.body.status).toBe('COMPLETED');
  });

  it('desde la web no se puede abrir (la fuente solo admite AGENT)', async () => {
    await http()
      .post('/agent-searches')
      .set('x-client-key', webKey())
      .send({ terms: ['react'] })
      .expect(409);
  });

  it('con la fuente desactivada en el Centro, el agente no puede buscar', async () => {
    await prisma.jobSource.update({ where: { name: WEB_AGENT_SOURCE_NAME }, data: { enabled: false } });
    const res = await http()
      .post('/agent-searches')
      .set('x-client-key', pluginKey())
      .send({ terms: ['react'] })
      .expect(409);
    expect(res.body.message).toMatch(/desactivada/);
  });

  it('un lanzamiento rechazado no deja búsquedas huérfanas', async () => {
    const definitions = await prisma.searchDefinition.count({ where: { path: 'WEB_PROSPECTING' } });
    expect(definitions).toBe(1);
  });
});
