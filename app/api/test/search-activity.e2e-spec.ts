import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Bandeja de actividad: lo que se lanzó (por quien sea) y cómo terminó,
// para que la web notifique el resultado aunque falle en el worker.
describe('Search activity (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  let definitionId: string;
  let sourceId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    const source = await prisma.jobSource.create({
      data: { name: 'Portal actividad ACT', path: 'PORTAL', access: 'API' },
    });
    sourceId = source.id;
    const definition = await prisma.searchDefinition.create({
      data: { name: 'Búsqueda ACT', path: 'PORTAL', sources: { create: [{ sourceId }] } },
    });
    definitionId = definition.id;
  });

  afterAll(async () => {
    await prisma.discoveryRun.deleteMany({ where: { searchDefinitionId: definitionId } });
    await prisma.searchDefinitionSource.deleteMany({ where: { searchDefinitionId: definitionId } });
    await prisma.searchDefinition.delete({ where: { id: definitionId } });
    await prisma.jobSource.delete({ where: { id: sourceId } });
    await app.close();
  });

  it('devuelve el lanzamiento fallido reciente con el motivo, y omite lo antiguo', async () => {
    const now = Date.now();
    await prisma.discoveryRun.create({
      data: {
        searchDefinitionId: definitionId,
        sourceId,
        status: 'FAILED',
        startedAt: new Date(now - 60_000),
        finishedAt: new Date(now - 10_000),
        errorCount: 1,
        errors: { message: 'The operation was aborted due to timeout' },
      },
    });
    await prisma.discoveryRun.create({
      data: {
        searchDefinitionId: definitionId,
        sourceId,
        status: 'COMPLETED',
        startedAt: new Date(now - 2 * 60 * 60 * 1000),
        finishedAt: new Date(now - 2 * 60 * 60 * 1000 + 5000),
      },
    });

    const res = await http().get('/runs/activity').set('x-client-key', webKey()).expect(200);
    const mine = res.body.filter((l: { searchDefinitionId: string }) => l.searchDefinitionId === definitionId);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      name: 'Búsqueda ACT',
      status: 'FAILED',
      total: 1,
      finished: 1,
      errors: [{ source: 'Portal actividad ACT', message: 'The operation was aborted due to timeout' }],
    });
  });

  it('incluye los que siguen en curso aunque empezaran hace mucho', async () => {
    await prisma.discoveryRun.create({
      data: {
        searchDefinitionId: definitionId,
        sourceId,
        status: 'RUNNING',
        startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000),
      },
    });
    const res = await http().get('/runs/activity').set('x-client-key', webKey()).expect(200);
    expect(
      res.body.some(
        (l: { searchDefinitionId: string; status: string }) =>
          l.searchDefinitionId === definitionId && l.status === 'RUNNING',
      ),
    ).toBe(true);
  });
});
