import { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma, createTenantWithData, migrateTestDb } from './helpers.js';

describe('Dinero en Decimal(18,4) (integración)', () => {
  let prisma: PrismaClient;
  const tenants: string[] = [];

  beforeAll(async () => {
    migrateTestDb();
    prisma = await createOwnerPrisma();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await cleanupTenants(tenants);
  });

  it('REQ-042: 0.1 + 0.2 se guarda y se lee como 0.3000 exacto, con su moneda', async () => {
    const { tenant, offer } = await createTenantWithData(prisma, 'DEC');
    tenants.push(tenant.id);
    const row = await prisma.offerPriceHistory.create({
      data: { tenantId: tenant.id, offerId: offer.id, amount: '0.1', currency: 'CUP' },
    });
    const [{ sum }] = await prisma.$queryRaw<{ sum: string }[]>`
      SELECT (amount + 0.2)::text AS sum FROM offer_price_history WHERE id = ${row.id}::uuid`;
    expect(sum).toBe('0.3000');
    const read = await prisma.offerPriceHistory.findUniqueOrThrow({ where: { id: row.id } });
    expect(read.amount.plus('0.2').toFixed(4)).toBe('0.3000');
    expect(read.currency).toBe('CUP');
  });

  it('REQ-042: el importe conserva 4 decimales sin redondeo binario', async () => {
    const { tenant, offer } = await createTenantWithData(prisma, 'DEC2');
    tenants.push(tenant.id);
    const updated = await prisma.offer.update({ where: { id: offer.id }, data: { currentPrice: '12345678901234.1234' } });
    expect(updated.currentPrice?.toFixed(4)).toBe('12345678901234.1234');
  });
});
