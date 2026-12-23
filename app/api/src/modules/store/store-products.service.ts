// Productos de la tienda ya guardados: listado, evolución y unión con los
// nuestros. No llama a la tienda.
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { notFound } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { DEFAULT_TZ, fromDay, toDay, todayIn } from '../fx/exchange-rate.service.js';
import { OwnProductsService, type PendingProduct } from './own-products.service.js';
import { type Presence, presenceOf, type Reads, readsOf } from './store-side.js';
import type { HistoryQuerySchema, PhotoSchema, ProductsQuerySchema, STOCK_STATES, StoreProductSchema } from './store.schemas.js';
import { NO_CONNECTION, StoreSyncService } from './store-sync.service.js';
import { DOUBTFUL_STOCK_WARNINGS, soldInDay } from './store-snapshot.js';

export type StorePhoto = z.infer<typeof PhotoSchema>;
export type StoreProductView = z.infer<typeof StoreProductSchema>;
type Suggestion = NonNullable<StoreProductView['suggestion']>;

/** Por debajo, dos nombres se parecen por casualidad. */
const MIN_SIMILARITY = 0.4;

const withRun = { syncRun: { select: { startedAt: true } } } as const;
const include = {
  tenantProduct: { select: { id: true, sku: true, name: true, archivedAt: true } },
  // Dos: para saber lo vendido hace falta también la anterior.
  snapshots: { orderBy: { day: 'desc' }, take: 2, include: withRun },
} satisfies Prisma.StoreProductInclude;
type ProductRow = Prisma.StoreProductGetPayload<{ include: typeof include }>;
type PhotoRow = ProductRow['snapshots'][number];

const text = (value: Prisma.Decimal | null) => value?.toFixed(4) ?? null;

function photoView(row: PhotoRow, previous: PhotoRow | null): StorePhoto {
  const sold = (photo: PhotoRow) => ({ day: photo.day, sold: text(photo.sold) });
  return {
    day: fromDay(row.day),
    readAt: row.syncRun?.startedAt.toISOString() ?? null,
    currency: row.currency,
    price: text(row.price),
    salePrice: text(row.salePrice),
    priceFrom: text(row.priceFrom),
    priceTo: text(row.priceTo),
    priceUsd: text(row.priceUsd),
    salePriceUsd: text(row.salePriceUsd),
    priceFromUsd: text(row.priceFromUsd),
    priceToUsd: text(row.priceToUsd),
    rate: row.rate?.toFixed() ?? null,
    rateDate: row.rateDate ? fromDay(row.rateDate) : null,
    rateSeries: row.rateSeries,
    available: row.available,
    stock: text(row.stock),
    sold: text(row.sold),
    ...soldInDay(previous && sold(previous), sold(row)),
    warnings: row.warnings,
  };
}

/** El mismo criterio que `presenceOf`, para filtrar en la base. */
function presenceWhere(presence: Presence, { last, complete }: Reads): Prisma.StoreProductWhereInput {
  if (presence === 'OCULTO') return { hiddenAt: { not: null } };
  const visible = last ? { lastSeenAt: { gte: last } } : {};
  if (presence === 'VISIBLE') return { hiddenAt: null, ...visible };
  const gone: Prisma.StoreProductWhereInput = complete
    ? { lastSeenAt: { lt: complete }, NOT: { externalId: { startsWith: 'combo:' } } }
    : { id: { in: [] } };
  return { hiddenAt: null, AND: [{ NOT: visible }, presence === 'RETIRADO' ? gone : { NOT: gone }] };
}

@Injectable()
export class StoreProductsService {
  constructor(
    private readonly db: TenantDb,
    private readonly sync: StoreSyncService,
    private readonly own: OwnProductsService,
  ) {}

  list(tenantId: string, q: z.infer<typeof ProductsQuerySchema>) {
    return this.db.run(tenantId, async (tx) => {
      const connectionId = await this.connectionId(tx);
      const reads = await readsOf(tx, connectionId);
      const pending = await this.own.pending(tx, connectionId);
      const words = (q.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8);
      const where: Prisma.StoreProductWhereInput = {
        connectionId,
        ...(q.linked ? { tenantProductId: q.linked === 'true' ? { not: null } : null } : {}),
        AND: [
          q.productId ? { tenantProductId: q.productId } : {},
          q.presence ? presenceWhere(q.presence, reads) : {},
          q.pending ? { id: { in: [...pending.keys()] } } : {},
          q.stock ? { id: { in: await this.idsWithStock(tx, connectionId, q.stock) } } : {},
          ...words.map((word) => {
            const contains = { contains: word.replace(/[\\%_]/g, (c) => `\\${c}`), mode: 'insensitive' as const };
            return { OR: [{ name: contains }, { sku: contains }, { brand: contains }] };
          }),
        ],
      };
      const rows = await tx.storeProduct.findMany({
        where,
        include,
        orderBy: [{ name: 'asc' }, { externalId: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      });
      const suggestions = await this.suggest(tx, rows);
      return {
        items: rows.map((row) => this.view(row, reads, suggestions, pending)),
        total: await tx.storeProduct.count({ where }),
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  history(tenantId: string, id: string, { days }: z.infer<typeof HistoryQuerySchema>, now = new Date()) {
    return this.db.run(tenantId, async (tx) => {
      const product = await this.one(tx, id);
      const from = toDay(todayIn(DEFAULT_TZ, now));
      from.setUTCDate(from.getUTCDate() - days + 1);
      const rows = await tx.storeProductSnapshot.findMany({ where: { storeProductId: id, day: { gte: from } }, orderBy: { day: 'asc' }, include: withRun });
      // La de antes no se enseña, pero de ella sale lo vendido el primer día.
      const before = await tx.storeProductSnapshot.findFirst({ where: { storeProductId: id, day: { lt: from } }, orderBy: { day: 'desc' }, include: withRun });
      return { product, photos: rows.map((row, i) => photoView(row, i === 0 ? before : rows[i - 1])) };
    });
  }

  /** Une a mano; sustituye a la unión que hubiera. */
  link(tenantId: string, id: string, productId: string) {
    return this.db.run(tenantId, async (tx) => {
      const before = await this.find(tx, id);
      // Decir que es el mismo que uno archivado vale: lo une, y sigue archivado.
      const asked = (await this.own.pending(tx, before.connectionId)).get(id)?.id === productId;
      // Una clave ajena no mira la empresa: se comprueba aquí, con RLS.
      const product = await tx.tenantProduct.findFirst({ where: { id: productId, ...(asked ? {} : { archivedAt: null }) }, select: { id: true } });
      if (!product) throw notFound('Producto no encontrado');
      return this.setLink(tx, before, product.id);
    });
  }

  /** No es ninguno de los nuestros: lo crea en Productos y lo une. */
  createProduct(tenantId: string, id: string) {
    return this.db.run(tenantId, async (tx) => {
      const product = await this.own.createFrom(tx, tenantId, assertUuid(id));
      this.db.describe({ entityType: 'tenant_product', entityId: product.id, before: null, after: { sku: product.sku, name: product.name, storeProductId: id } });
      return this.one(tx, id);
    });
  }

  /** Separa; la lectura diaria ya no vuelve a unirlo ni a crearlo sola. */
  unlink(tenantId: string, id: string) {
    return this.db.run(tenantId, async (tx) => this.setLink(tx, await this.find(tx, id), null));
  }

  private async setLink(tx: TenantTx, before: { id: string; tenantProductId: string | null }, productId: string | null) {
    await tx.storeProduct.update({ where: { id: before.id }, data: { tenantProductId: productId } });
    this.db.describe({ entityType: 'store_product', entityId: before.id, before: { productId: before.tenantProductId }, after: { productId } });
    return this.one(tx, before.id);
  }

  // ---------- Internas ----------

  private async connectionId(tx: TenantTx): Promise<string> {
    return (await this.sync.connectionOf(tx))?.id ?? NO_CONNECTION;
  }

  /** Los que están así en su última foto. Los estados, en STOCK_STATES. */
  private async idsWithStock(tx: TenantTx, connectionId: string, state: (typeof STOCK_STATES)[number]): Promise<string[]> {
    // Un «no disponible» sin cantidad sale del mismo cálculo de la tienda que el 0 dudoso: no basta.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM store_product p
        LEFT JOIN LATERAL (SELECT s.stock, s.available, s.warnings FROM store_product_snapshot s WHERE s.store_product_id = p.id ORDER BY s.day DESC LIMIT 1) f ON true
       WHERE p.connection_id = ${connectionId}::uuid
         AND CASE WHEN f.warnings && ${DOUBTFUL_STOCK_WARNINGS}::text[] THEN 'SIN_CONFIRMAR'
                  WHEN f.stock > 0 THEN 'CON_EXISTENCIAS'
                  WHEN f.stock <= 0 THEN 'SIN_EXISTENCIAS'
                  WHEN f.available THEN 'CON_EXISTENCIAS'
                  ELSE 'SIN_CONFIRMAR' END = ${state}`;
    return rows.map((r) => r.id);
  }

  private async find(tx: TenantTx, id: string): Promise<ProductRow> {
    const row = await tx.storeProduct.findFirst({ where: { id: assertUuid(id) }, include });
    if (!row) throw notFound('Producto de la tienda no encontrado');
    return row;
  }

  private async one(tx: TenantTx, id: string): Promise<StoreProductView> {
    const row = await this.find(tx, id);
    return this.view(row, await readsOf(tx, row.connectionId), await this.suggest(tx, [row]), await this.own.pending(tx, row.connectionId));
  }

  private view(row: ProductRow, reads: Reads, suggestions: Map<string, Suggestion>, pending: Map<string, PendingProduct>): StoreProductView {
    const [latest, previous = null] = row.snapshots;
    const ours = row.tenantProduct;
    return {
      id: row.id,
      externalId: row.externalId,
      kind: row.externalId.startsWith('combo:') ? 'combo' : 'product',
      name: row.name,
      slug: row.slug,
      sku: row.sku,
      brand: row.brand,
      categories: row.categories,
      hasVariants: row.hasVariants,
      presence: presenceOf(row, reads),
      hiddenAt: row.hiddenAt?.toISOString() ?? null,
      firstSeenAt: row.firstSeenAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      product: ours && { id: ours.id, sku: ours.sku, name: ours.name, archived: ours.archivedAt !== null },
      suggestion: suggestions.get(row.id) ?? null,
      pending: pending.get(row.id) ?? null,
      latest: latest ? photoView(latest, previous) : null,
    };
  }

  /**
   * Para lo que sigue sin unir: el producto nuestro con el mismo sku (la lectura no
   * lo unió porque está repetido o alguien lo separó) o, si no, el de nombre más
   * parecido. Solo se propone.
   */
  private async suggest(tx: TenantTx, rows: ProductRow[]): Promise<Map<string, Suggestion>> {
    const ids = rows.filter((row) => !row.tenantProductId).map((row) => row.id);
    if (ids.length === 0) return new Map();
    const found = await tx.$queryRaw<(Omit<Suggestion, 'reason'> & { storeProductId: string; sameSku: boolean })[]>`
      SELECT s.id AS "storeProductId", best.* FROM store_product s
       CROSS JOIN LATERAL (
         SELECT p.id, p.sku, p.name, COALESCE(upper(p.sku) = upper(s.sku), false) AS "sameSku",
                round(similarity(p.name, s.name)::numeric, 2)::float8 AS score
           FROM tenant_product p
          WHERE p.archived_at IS NULL AND (upper(p.sku) = upper(s.sku) OR similarity(p.name, s.name) >= ${MIN_SIMILARITY})
          ORDER BY 4 DESC, similarity(p.name, s.name) DESC, p.sku
          LIMIT 1
       ) best
       WHERE s.id = ANY(${ids}::uuid[])`;
    return new Map(found.map(({ storeProductId, sameSku, ...ours }) => [storeProductId, { ...ours, reason: sameSku ? ('SKU' as const) : ('NOMBRE' as const) }]));
  }
}
