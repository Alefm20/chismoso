import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { listAtsCompanyBoards } from '../src/modules/sources/ats-boards.js';

describe('ATS boards provider (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.companyTarget.deleteMany({ where: { company: { name: { endsWith: 'ATSB' } } } });
    await prisma.company.deleteMany({ where: { name: { endsWith: 'ATSB' } } });
    await app.close();
  });

  it('solo devuelve empresas con tablero que siguen siendo objetivo', async () => {
    const board = [{ provider: 'GREENHOUSE', token: 'acme' }];
    const active = await prisma.company.create({ data: { name: 'Activa ATSB', atsBoards: board } });
    await prisma.companyTarget.create({ data: { companyId: active.id, path: 'WEB_PROSPECTING' } });
    const discarded = await prisma.company.create({ data: { name: 'Descartada ATSB', atsBoards: board } });
    await prisma.companyTarget.create({
      data: { companyId: discarded.id, path: 'WEB_PROSPECTING', status: 'DISCARDED' },
    });
    await prisma.company.create({ data: { name: 'Sin tablero ATSB' } });

    const names = (await listAtsCompanyBoards(prisma)).map((c) => c.companyName);
    expect(names).toContain('Activa ATSB');
    expect(names).not.toContain('Descartada ATSB');
    expect(names).not.toContain('Sin tablero ATSB');
  });
});
