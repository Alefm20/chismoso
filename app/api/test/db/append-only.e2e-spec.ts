import { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma, createTenantWithData, migrateTestDb } from './helpers.js';

describe('Tablas append-only (integración)', () => {
  // Rol dueño: el trigger bloquea incluso a quien tiene permisos de UPDATE/DELETE.
  let prisma: PrismaClient;
  let tenantId: string;
  let auditId: string;
  let historyId: string;

  beforeAll(async () => {
    migrateTestDb();
    prisma = await createOwnerPrisma();
    const { tenant, offer } = await createTenantWithData(prisma, 'AO');
    tenantId = tenant.id;
    auditId = (
      await prisma.auditEvent.create({
        data: { tenantId: tenant.id, actorType: 'SYSTEM', action: 'test.crear', entityType: 'offer', entityId: offer.id },
      })
    ).id;
    historyId = (
      await prisma.offerPriceHistory.create({
        data: { tenantId: tenant.id, offerId: offer.id, amount: '100.5000', currency: 'USD' },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    if (tenantId) await cleanupTenants([tenantId]);
  });

  it('REQ-042: UPDATE sobre audit_event falla', async () => {
    await expect(
      prisma.auditEvent.update({ where: { id: auditId }, data: { action: 'cambiado' } }),
    ).rejects.toThrow(/append-only/);
  });

  it('REQ-042: DELETE sobre audit_event falla', async () => {
    await expect(prisma.auditEvent.delete({ where: { id: auditId } })).rejects.toThrow(/append-only/);
  });

  it('REQ-042: UPDATE sobre offer_price_history falla', async () => {
    await expect(
      prisma.offerPriceHistory.update({ where: { id: historyId }, data: { amount: '1' } }),
    ).rejects.toThrow(/append-only/);
  });

  it('REQ-042: DELETE sobre offer_price_history falla', async () => {
    await expect(prisma.offerPriceHistory.delete({ where: { id: historyId } })).rejects.toThrow(/append-only/);
  });

  it('REQ-098: TRUNCATE tampoco vacía la auditoría ni el historial', async () => {
    for (const table of ['audit_event', 'offer_price_history']) {
      await expect(prisma.$executeRawUnsafe(`TRUNCATE ${table}`)).rejects.toThrow(/append-only/);
    }
  });
});
