import { randomUUID } from 'node:crypto';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { cleanupTenants, createOwnerPrisma, createTenantWithData, migrateTestDb } from './helpers.js';

describe('Restricciones únicas (integración)', () => {
  let prisma: PrismaClient;
  const emails: string[] = [];
  let a: Awaited<ReturnType<typeof createTenantWithData>>;
  let b: Awaited<ReturnType<typeof createTenantWithData>>;

  beforeAll(async () => {
    migrateTestDb();
    prisma = await createOwnerPrisma();
    a = await createTenantWithData(prisma, 'UA');
    b = await createTenantWithData(prisma, 'UB');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await cleanupTenants([a?.tenant.id, b?.tenant.id].filter(Boolean), emails);
  });

  it('REQ-040: un Offer repetido (mismo channelId y externalId) falla', async () => {
    await expect(
      prisma.offer.create({
        data: { tenantId: a.tenant.id, channelId: a.channel.id, externalId: a.offer.externalId, title: 'Repetida' },
      }),
    ).rejects.toThrow(/Unique constraint/);
  });

  it('REQ-040: un SKU repetido en el mismo tenant falla, pero en otro tenant se admite', async () => {
    await expect(
      prisma.tenantProduct.create({ data: { tenantId: a.tenant.id, sku: 'SKU-UA', name: 'Otro' } }),
    ).rejects.toThrow(/Unique constraint/);
    await expect(
      prisma.tenantProduct.create({ data: { tenantId: b.tenant.id, sku: 'SKU-UA', name: 'Mismo SKU en B' } }),
    ).resolves.toMatchObject({ sku: 'SKU-UA' });
  });

  it('REQ-040: solo una estrategia activa por canal (índice único parcial)', async () => {
    const base = { tenantId: a.tenant.id, channelId: a.channel.id, json: {}, createdBy: 'PERSONA' as const };
    const active = { isActive: true, status: 'APROBADA' as const, approvedBy: randomUUID(), approvedAt: new Date() };
    await prisma.strategy.create({ data: { ...base, version: 1, ...active } });
    await prisma.strategy.create({ data: { ...base, version: 2, isActive: false } });
    await expect(prisma.strategy.create({ data: { ...base, version: 3, ...active } })).rejects.toThrow(
      /Unique constraint/,
    );
    await expect(prisma.strategy.create({ data: { ...base, version: 2 } })).rejects.toThrow(/Unique constraint/);
  });

  it('REQ-040: tenant.slug y membership(userId, tenantId) son únicos', async () => {
    await expect(prisma.tenant.create({ data: { name: 'x', slug: a.tenant.slug } })).rejects.toThrow(
      /Unique constraint/,
    );
    const role = await prisma.role.create({ data: { tenantId: a.tenant.id, key: 'r', name: 'R' } });
    emails.push(`u-${a.tenant.slug}@example.com`);
    const user = await prisma.user.create({ data: { email: emails[0] } });
    const m = { tenantId: a.tenant.id, userId: user.id, roleId: role.id };
    await prisma.membership.create({ data: m });
    await expect(prisma.membership.create({ data: m })).rejects.toThrow(/Unique constraint/);
  });

  it('REQ-040: una sola ejecución EN_CURSO por canal', async () => {
    const run = { tenantId: a.tenant.id, channelId: a.channel.id };
    await prisma.scrapeRun.create({ data: run });
    await expect(prisma.scrapeRun.create({ data: run })).rejects.toThrow(/Unique constraint/);
    await prisma.scrapeRun.create({ data: { ...run, status: 'COMPLETADA' } });
  });

  it('REQ-040: una foto por producto de la tienda y día, y una lectura EN_CURSO por conexión', async () => {
    const tenantId = a.tenant.id;
    const store = await prisma.storeConnection.create({ data: { tenantId, baseUrl: 'https://tienda.example' } });
    await prisma.storeSyncRun.create({ data: { tenantId, connectionId: store.id } });
    await expect(prisma.storeSyncRun.create({ data: { tenantId, connectionId: store.id } })).rejects.toThrow(/Unique constraint/);
    const product = await prisma.storeProduct.create({ data: { tenantId, connectionId: store.id, externalId: '1', name: 'Panel' } });
    await expect(
      prisma.storeProduct.create({ data: { tenantId, connectionId: store.id, externalId: '1', name: 'Panel' } }),
    ).rejects.toThrow(/Unique constraint/);
    const shot = { tenantId, storeProductId: product.id, day: new Date('2026-12-23'), price: '10.10', currency: 'USD' };
    await prisma.storeProductSnapshot.create({ data: shot });
    await expect(prisma.storeProductSnapshot.create({ data: shot })).rejects.toThrow(/Unique constraint/);
  });

  it('REQ-040: el resumen diario no se duplica aunque categoría, producto o competidor vayan vacíos', async () => {
    const market = await prisma.market.upsert({
      where: { key: 'test-diario' }, update: {}, create: { key: 'test-diario', name: 'Test', comparableUnit: 'USD/u' },
    });
    const stat = {
      tenantId: a.tenant.id, day: new Date('2026-12-23'), marketId: market.id,
      offers: 3, sellers: 2, minUsd: '1', medianUsd: '2', maxUsd: '3',
    };
    try {
      await prisma.marketDailyStat.create({ data: stat });
      await expect(prisma.marketDailyStat.create({ data: stat })).rejects.toThrow(/Unique constraint/);
    } finally {
      await prisma.marketDailyStat.deleteMany({ where: { marketId: market.id } });
      await prisma.market.delete({ where: { id: market.id } });
    }
  });

  it('REQ-040: la hora diaria de un canal va de 0 a 23', async () => {
    await expect(
      prisma.sourceChannel.update({ where: { id: a.channel.id }, data: { dailyHour: 24 } }),
    ).rejects.toThrow(/daily_hour/);
  });
});
