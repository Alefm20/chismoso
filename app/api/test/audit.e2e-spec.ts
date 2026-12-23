import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { AuditService } from '../src/core/audit/audit.service.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { purgeAudit } from './helpers/purge-audit.js';

// Integración contra Postgres real (DEC-028): base de pruebas.
describe('AuditService (e2e)', () => {
  let app: INestApplication;
  let audit: AuditService;
  let prisma: PrismaService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    audit = app.get(AuditService);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await purgeAudit(prisma, { entityType: 'test-entity' });
    await app.close();
  });

  it('records an event and lists it back for its entity', async () => {
    const created = await audit.record({
      actorType: 'PERSON',
      actorId: 'user-1',
      action: 'created',
      entityType: 'test-entity',
      entityId: 'entity-1',
      after: { name: 'hello' },
    });

    expect(created.id).toBeDefined();

    const events = await audit.listForEntity('test-entity', 'entity-1');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actorType: 'PERSON',
      action: 'created',
      entityType: 'test-entity',
      entityId: 'entity-1',
    });
  });

  it('does not expose update or delete methods', () => {
    expect((audit as unknown as Record<string, unknown>).update).toBeUndefined();
    expect((audit as unknown as Record<string, unknown>).delete).toBeUndefined();
  });
});
