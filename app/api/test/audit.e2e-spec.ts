import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { AuditService } from '../src/core/audit/audit.service.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { principalTenantId } from './helpers/owner-session.js';
import { createOwnerPrisma, testDbUrl } from './db/helpers.js';
import { purgeAudit } from './helpers/purge-audit.js';

// Integración contra Postgres real (DEC-028): base de pruebas.
describe('AuditService (e2e)', () => {
  let app: INestApplication;
  let audit: AuditService;
  let prisma: PrismaClient; // rol dueño: solo prepara y comprueba datos
  let tenantId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = testDbUrl(); // chismoso_api: con RLS, como en producción
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    audit = app.get(AuditService);
    prisma = await createOwnerPrisma();
    tenantId = await principalTenantId(prisma);
  });

  afterAll(async () => {
    await purgeAudit(prisma, { entityType: 'test-entity' });
    await app.close();
    await prisma.$disconnect();
  });

  it('records an event and lists it back for its entity', async () => {
    const created = await audit.record({
      tenantId,
      actorType: 'PERSON',
      actorId: 'user-1',
      action: 'created',
      entityType: 'test-entity',
      entityId: 'entity-1',
      after: { name: 'hello' },
    });

    expect(created.id).toBeDefined();

    const events = await audit.listForEntity(tenantId, 'test-entity', 'entity-1');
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
