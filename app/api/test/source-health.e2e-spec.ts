import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Estado de las fuentes en el catálogo y botón «Probar fuente». La red se
// simula en la frontera (fetch): los tests nunca llaman a los portales.
describe('Source health (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  let remoteOkId: string;
  let unknownId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.jobSource.deleteMany({ where: { name: { in: ['RemoteOK', 'Portal HEALTH'] } } });
    remoteOkId = (await prisma.jobSource.create({ data: { name: 'RemoteOK', path: 'PORTAL', access: 'API' } })).id;
    unknownId = (await prisma.jobSource.create({ data: { name: 'Portal HEALTH', path: 'PORTAL', access: 'API' } })).id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.jobSource.deleteMany({ where: { id: { in: [remoteOkId, unknownId] } } });
    await app.close();
  });

  const healthOf = async (id: string) =>
    (await http().get('/sources').set('x-client-key', webKey()).expect(200)).body.find(
      (s: { id: string }) => s.id === id,
    ).health;

  it('GET /sources incluye el estado de cada fuente', async () => {
    expect(await healthOf(remoteOkId)).toBe('READY');
    expect(await healthOf(unknownId)).toBe('NO_CONNECTOR');
  });

  it('probar una fuente que falla la marca como no disponible con el motivo', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
    const res = await http().post(`/sources/${remoteOkId}/test`).set('x-client-key', webKey()).expect(201);
    expect(res.body).toMatchObject({ ok: false, health: 'UNAVAILABLE' });
    expect(res.body.error).toMatch(/502/);
    expect(await healthOf(remoteOkId)).toBe('UNAVAILABLE');
  });

  it('probarla cuando responde la deja lista y cuenta los resultados', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      Response.json([{ legal: 'x' }, { id: '1', slug: 'dev-acme', company: 'Acme', position: 'Dev', url: 'https://remoteok.com/1', tags: [] }]),
    );
    const res = await http().post(`/sources/${remoteOkId}/test`).set('x-client-key', webKey()).expect(201);
    expect(res.body).toMatchObject({ ok: true, health: 'READY', results: 1 });
  });

  it('probar una fuente sin conector no llama a nada', async () => {
    const res = await http().post(`/sources/${unknownId}/test`).set('x-client-key', webKey()).expect(201);
    expect(res.body).toMatchObject({ ok: false, health: 'NO_CONNECTOR' });
  });
});
