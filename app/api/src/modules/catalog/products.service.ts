// Productos propios de la empresa (tenant_product, RLS) e importación de Excel
// en dos pasos. Todo pasa por TenantDb.run: con la sesión de A nunca se ven ni se
// tocan los SKU de B. Un SKU es el mismo aunque cambien sus mayúsculas.
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { AuditService } from '../../core/audit/audit.service.js';
import { AppError, conflict, notFound, unprocessable } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { type StoreSide, storeSides } from '../store/store-side.js';
import { comparableOf } from '../study/comparable-unit.js';
import { CatalogService, likeWords, lockCatalog } from './catalog.service.js';
import type { CreateProductSchema, ImportCommitSchema, ProductsQuerySchema, UpdateProductSchema } from './catalog.schemas.js';
import { createMatcher, ImportFileError, parseProductsXlsx, type ParsedImportRow, type SuggestedMatch } from './excel-import.js';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const PREVIEW_TTL_MS = 30 * 60 * 1000;
/** Tope de filas en memoria entre todas las vistas previas activas. */
export const MAX_PREVIEW_ROWS = 200_000;
/** Y de lo que ocupan, aproximado: unas 40 importaciones normales de 5.000 filas. */
export const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;

/** Lo que entrega multer (memoria) de un archivo subido. */
export type UploadedXlsx = { originalname: string; mimetype: string; size: number; buffer: Buffer };

type PreviewRow = ParsedImportRow & { match: SuggestedMatch | null };
type StoredPreview = { id: string; tenantId: string; userId: string; fileName: string; rows: PreviewRow[]; bytes: number; expiresAt: number };

/** Memoria aproximada: 2 bytes por carácter y 200 por fila para los objetos. */
const previewBytes = (rows: PreviewRow[]) =>
  rows.reduce((n, r) => n + 200 + 2 * (r.sku.length + r.name.length + r.errors.reduce((m, e) => m + e.length, 0) + (r.match ? r.match.brand.length + r.match.model.length + 36 : 0)), 0);

/**
 * Vistas previas en memoria del proceso (30 min). Una sola activa por
 * (empresa, persona): la nueva sustituye a la anterior. Si entre todas
 * superan MAX_PREVIEW_ROWS filas o MAX_PREVIEW_BYTES, la nueva se rechaza (429
 * IMPORT_BUSY) sin expulsar las de otras empresas ni la anterior de esa persona. El commit solo acepta las de la
 * misma empresa y persona; al reiniciar la API se pierden.
 */
export class ImportPreviewStore {
  private readonly items = new Map<string, StoredPreview>();

  constructor(
    private readonly maxRows = MAX_PREVIEW_ROWS,
    private readonly maxBytes = MAX_PREVIEW_BYTES,
  ) {}

  put(entry: Omit<StoredPreview, 'id' | 'bytes' | 'expiresAt'>, now = Date.now()): StoredPreview {
    let rows = entry.rows.length;
    const size = previewBytes(entry.rows);
    let bytes = size;
    const replaced: string[] = [];
    for (const [id, p] of this.items) {
      if (p.expiresAt <= now) this.items.delete(id);
      else if (p.tenantId === entry.tenantId && p.userId === entry.userId) replaced.push(id);
      else {
        rows += p.rows.length;
        bytes += p.bytes;
      }
    }
    if (rows > this.maxRows || bytes > this.maxBytes) {
      throw new AppError(429, 'IMPORT_BUSY', 'Hay demasiadas importaciones en curso: prueba de nuevo en unos minutos');
    }
    for (const id of replaced) this.items.delete(id);
    const stored = { ...entry, bytes: size, id: randomUUID(), expiresAt: now + PREVIEW_TTL_MS };
    this.items.set(stored.id, stored);
    return stored;
  }

  get(id: string, tenantId: string, userId: string, now = Date.now()): StoredPreview | null {
    const p = this.items.get(id);
    if (!p || p.expiresAt <= now || p.tenantId !== tenantId || p.userId !== userId) return null;
    return p;
  }

  delete(id: string) {
    this.items.delete(id);
  }

  get size() {
    return this.items.size;
  }
}

const productInclude = { masterProduct: { include: { category: { include: { market: true } } } } } satisfies Prisma.TenantProductInclude;
type ProductRow = Prisma.TenantProductGetPayload<{ include: typeof productInclude }>;

@Injectable()
export class ProductsService {
  constructor(
    private readonly db: TenantDb,
    private readonly catalog: CatalogService,
    private readonly previews: ImportPreviewStore,
    private readonly audit: AuditService,
  ) {}

  productView(p: ProductRow, store: StoreSide | null = null) {
    const m = p.masterProduct;
    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      stockOnHand: p.stockOnHand.toFixed(4),
      master: m
        ? {
            id: m.id,
            brand: m.brand,
            model: m.model,
            ...comparableOf(m),
            marketKey: m.category.market.key,
            categoryPath: m.category.path,
          }
        : null,
      store,
      archivedAt: p.archivedAt?.toISOString() ?? null,
    };
  }

  /**
   * Productos sin archivar, por SKU. Cada palabra de `q.q` debe estar en el SKU, el
   * nombre, la marca o el modelo. Página 1 y 25 por página si no se indica (máximo 100).
   */
  async search(ctx: RequestCtx, q: Partial<z.infer<typeof ProductsQuerySchema>>) {
    const page = q.page ?? 1;
    const pageSize = Math.min(q.pageSize ?? 25, 100);
    return this.db.run(tenantOf(ctx), async (tx) => {
      const masterWhere: Prisma.MasterProductWhereInput =
        q.market || q.category
          ? { category: { ...(q.market ? { market: { key: q.market } } : {}), ...(q.category ? await this.catalog.categorySubtree(tx, q.category) : {}) } }
          : {};
      const where: Prisma.TenantProductWhereInput = {
        archivedAt: q.archived ? { not: null } : null,
        ...(Object.keys(masterWhere).length ? { masterProduct: masterWhere } : {}),
        AND: likeWords(q.q).map((like) => {
          const contains = { contains: like.slice(1, -1), mode: 'insensitive' as const };
          return { OR: [{ sku: contains }, { name: contains }, { masterProduct: { brand: contains } }, { masterProduct: { model: contains } }] };
        }),
      };
      const [items, total] = await Promise.all([
        tx.tenantProduct.findMany({ where, include: productInclude, orderBy: { sku: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }),
        tx.tenantProduct.count({ where }),
      ]);
      const sides = await storeSides(tx, items.map((p) => p.id));
      return { items: items.map((p) => this.productView(p, sides.get(p.id))), total, page, pageSize };
    });
  }

  async get(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      const p = await tx.tenantProduct.findFirst({ where: { id }, include: productInclude });
      if (!p) throw notFound('Producto no encontrado');
      return this.productView(p, (await storeSides(tx, [id])).get(id));
    });
  }

  private async assertMaster(tx: TenantTx, masterProductId: string | null | undefined) {
    if (!masterProductId) return;
    const m = await tx.masterProduct.findFirst({ where: { id: masterProductId, archivedAt: null }, select: { id: true } });
    if (!m) throw unprocessable('MASTER_INVALID', 'El producto maestro no existe', { fieldErrors: { masterProductId: ['El producto maestro no existe'] } });
  }

  /** Productos de la empresa, archivados incluidos, con alguno de esos SKU. */
  private skusInUse(tx: TenantTx, skus: string[]) {
    return tx.$queryRaw<{ id: string; sku: string; archived: boolean }[]>`
      SELECT id, sku, archived_at IS NOT NULL AS archived FROM tenant_product
       WHERE upper(sku) IN (SELECT upper(s) FROM unnest(${skus}::text[]) AS s)`;
  }

  private async assertSkuFree(tx: TenantTx, tenantId: string, sku: string, exceptId?: string) {
    await lockCatalog(tx, `sku:${tenantId}`);
    const dup = (await this.skusInUse(tx, [sku])).find((p) => p.id !== exceptId);
    if (dup) {
      throw new AppError(409, 'SKU_EXISTS', `El SKU ${dup.sku} ya existe en tu catálogo${dup.archived ? ' (archivado)' : ''}`, { productId: dup.id, archived: dup.archived });
    }
  }

  async create(ctx: RequestCtx, input: z.infer<typeof CreateProductSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      await this.assertMaster(tx, input.masterProductId);
      await this.assertSkuFree(tx, tenantId, input.sku);
      const created = await tx.tenantProduct.create({
        data: { tenantId, sku: input.sku, name: input.name, stockOnHand: input.stockOnHand, masterProductId: input.masterProductId ?? null },
        include: productInclude,
      });
      const view = this.productView(created);
      this.db.describe({ entityType: 'tenant_product', entityId: created.id, before: null, after: view as Prisma.InputJsonValue });
      return view;
    });
  }

  async update(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateProductSchema>) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      const { archived, ...data } = input;
      const before = await tx.tenantProduct.findFirst({ where: { id, ...(archived === false ? {} : { archivedAt: null }) }, include: productInclude });
      if (!before) throw notFound('Producto no encontrado');
      if (input.masterProductId !== before.masterProductId) await this.assertMaster(tx, input.masterProductId);
      if (input.sku !== undefined && input.sku !== before.sku) await this.assertSkuFree(tx, tenantOf(ctx), input.sku, id);
      const after = await tx.tenantProduct.update({ where: { id }, data: { ...data, ...(archived === false ? { archivedAt: null } : {}) }, include: productInclude });
      const view = this.productView(after);
      this.db.describe({ entityType: 'tenant_product', entityId: id, before: this.productView(before) as Prisma.InputJsonValue, after: view as Prisma.InputJsonValue });
      return { ...view, store: (await storeSides(tx, [id])).get(id) ?? null };
    });
  }

  async archive(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.db.run(tenantOf(ctx), async (tx) => {
      const before = await tx.tenantProduct.findFirst({ where: { id, archivedAt: null }, include: productInclude });
      if (!before) throw notFound('Producto no encontrado');
      const after = await tx.tenantProduct.update({ where: { id }, data: { archivedAt: new Date() }, include: productInclude });
      this.db.describe({ entityType: 'tenant_product', entityId: id, before: this.productView(before) as Prisma.InputJsonValue, after: this.productView(after) as Prisma.InputJsonValue });
      return { ok: true as const };
    });
  }

  // ---------- Importación ----------
  static assertXlsx(file: UploadedXlsx | undefined): asserts file is UploadedXlsx {
    if (!file) throw unprocessable('IMPORT_FILE_REQUIRED', 'Adjunta un solo archivo .xlsx en el campo «file»');
    if (file.size > MAX_IMPORT_BYTES) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'El archivo supera 5 MB');
    const zip = file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!/\.xlsx$/i.test(file.originalname) || !zip) throw unprocessable('IMPORT_INVALID_FILE', 'Solo se admiten archivos Excel .xlsx');
  }

  async preview(ctx: RequestCtx, file: UploadedXlsx | undefined) {
    ProductsService.assertXlsx(file);
    const tenantId = tenantOf(ctx);
    let parsed;
    try {
      parsed = await parseProductsXlsx(file.buffer);
    } catch (err) {
      if (err instanceof ImportFileError) throw err.code === 'IMPORT_BUSY' ? new AppError(429, err.code, err.message) : unprocessable(err.code, err.message);
      throw err;
    }
    const { existing, masters } = await this.db.run(tenantId, async (tx) => ({
      existing: new Set((await this.skusInUse(tx, parsed.rows.map((r) => r.sku).filter((s) => !s.includes('\0')))).map((p) => p.sku.toUpperCase())),
      masters: await tx.masterProduct.findMany({ where: { archivedAt: null }, select: { id: true, brand: true, model: true, aliases: true }, orderBy: { id: 'asc' } }),
    }));
    const match = createMatcher(masters);
    const rows: PreviewRow[] = parsed.rows.map((r) => {
      const errors = existing.has(r.sku.toUpperCase()) ? [...r.errors, 'El SKU ya existe en tu catálogo'] : r.errors;
      return { ...r, errors, match: errors.length === 0 ? match(r.name) : null };
    });
    const fileName = file.originalname.slice(0, 200);
    const stored = this.previews.put({ tenantId, userId: ctx.userId, fileName, rows });
    const valid = rows.filter((r) => r.errors.length === 0).length;
    const summary = { previewId: stored.id, fileName, sheet: parsed.sheet, total: rows.length, valid, invalid: rows.length - valid };
    // La ruta va sin transacción única (@SkipAuditTx): subir y leer el archivo puede tardar más que ella.
    await this.audit.record({ actorType: 'PERSON', actorId: ctx.userId, action: 'catalogo.importar.vista_previa', entityType: 'import_preview', entityId: stored.id, after: summary });
    return { ...summary, headerRow: parsed.headerRow, columns: parsed.columns, expiresAt: new Date(stored.expiresAt).toISOString(), rows };
  }

  /** Crea todas las filas válidas en una sola transacción, o ninguna. */
  async commit(ctx: RequestCtx, input: z.infer<typeof ImportCommitSchema>) {
    const tenantId = tenantOf(ctx);
    const preview = this.previews.get(input.previewId, tenantId, ctx.userId);
    if (!preview) throw notFound('La vista previa no existe o ha caducado: vuelve a subir el archivo');
    const valid = preview.rows.filter((r) => r.errors.length === 0);
    if (valid.length === 0) throw unprocessable('IMPORT_EMPTY', 'No hay filas válidas que importar');
    const result = await this.db.run(tenantId, async (tx) => {
      // Los maestros sugeridos se vuelven a comprobar dentro de la transacción.
      const suggested = [...new Set(valid.map((r) => r.match?.masterProductId).filter((id): id is string => Boolean(id)))];
      const alive = new Set(
        input.applyMatches && suggested.length
          ? (await tx.masterProduct.findMany({ where: { id: { in: suggested }, archivedAt: null }, select: { id: true } })).map((m) => m.id)
          : [],
      );
      const stale = (reason = 'Algún SKU ya existe en tu catálogo') => conflict('IMPORT_CONFLICT', `${reason}: no se importó nada. Vuelve a subir el archivo.`);
      await lockCatalog(tx, `sku:${tenantId}`);
      if ((await this.skusInUse(tx, valid.map((r) => r.sku))).length > 0) throw stale();
      const data = valid.map((r) => ({
        tenantId,
        sku: r.sku,
        name: r.name,
        stockOnHand: r.stockOnHand,
        masterProductId: r.match && alive.has(r.match.masterProductId) ? r.match.masterProductId : null,
      }));
      try {
        await tx.tenantProduct.createMany({ data });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError) {
          if (err.code === 'P2002') throw stale();
          if (err.code === 'P2003') throw stale('Un producto maestro sugerido ya no existe');
        }
        throw err;
      }
      const matched = data.filter((d) => d.masterProductId).length;
      const summary = { created: data.length, matched, skipped: preview.rows.length - valid.length };
      this.db.describe({ entityType: 'tenant_product', entityId: preview.id, before: null, after: { ...summary, fileName: preview.fileName, skus: data.map((d) => d.sku) } });
      return summary;
    });
    this.previews.delete(preview.id);
    return result;
  }
}
