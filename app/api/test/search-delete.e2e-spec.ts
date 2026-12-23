import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Eliminar una búsqueda: se borran ella, sus fuentes vinculadas y sus
// ejecuciones; lo que encontró (empresas) se conserva desvinculado.
describe('Delete search definition (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  let sourceId: string;
  let companyId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    sourceId = (await prisma.jobSource.create({ data: { name: 'Portal DEL', path: 'PORTAL', access: 'API' } })).id;
    companyId = (await prisma.company.create({ data: { name: 'Acme DEL' } })).id;
  });

  afterAll(async () => {
    await prisma.companyTarget.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } });
    await prisma.discoveryRun.deleteMany({ where: { sourceId } });
    await prisma.searchDefinitionSource.deleteMany({ where: { sourceId } });
    await prisma.searchDefinition.deleteMany({ where: { name: { endsWith: 'DEL' } } });
    await prisma.jobSource.delete({ where: { id: sourceId } });
    await app.close();
  });

  async function definitionWithRun(status: 'RUNNING' | 'COMPLETED') {
    const definition = await prisma.searchDefinition.create({
      data: { name: `Búsqueda ${status} DEL`, path: 'PORTAL', sources: { create: [{ sourceId }] } },
    });
    await prisma.discoveryRun.create({
      data: {
        searchDefinitionId: definition.id,
        sourceId,
        status,
        finishedAt: status === 'COMPLETED' ? new Date() : null,
      },
    });
    return definition.id;
  }

  it('borra la búsqueda, sus fuentes y ejecuciones, y conserva las empresas desvinculadas', async () => {
    const id = await definitionWithRun('COMPLETED');
    const target = await prisma.companyTarget.create({
      data: { companyId, path: 'WEB_PROSPECTING', searchDefinitionId: id },
    });

    await http().delete(`/search-definitions/${id}`).set('x-client-key', webKey()).expect(200);

    expect(await prisma.searchDefinition.findUnique({ where: { id } })).toBeNull();
    expect(await prisma.discoveryRun.count({ where: { searchDefinitionId: id } })).toBe(0);
    expect(await prisma.searchDefinitionSource.count({ where: { searchDefinitionId: id } })).toBe(0);
    const kept = await prisma.companyTarget.findUniqueOrThrow({ where: { id: target.id } });
    expect(kept.searchDefinitionId).toBeNull();
  });

  it('no borra una búsqueda con ejecuciones en curso (409)', async () => {
    const id = await definitionWithRun('RUNNING');
    const res = await http().delete(`/search-definitions/${id}`).set('x-client-key', webKey()).expect(409);
    expect(res.body.message).toMatch(/en curso/);
    expect(await prisma.searchDefinition.findUnique({ where: { id } })).not.toBeNull();
  });

  it('404 si no existe', async () => {
    await http()
      .delete('/search-definitions/00000000-0000-4000-8000-000000000000')
      .set('x-client-key', webKey())
      .expect(404);
  });
});
