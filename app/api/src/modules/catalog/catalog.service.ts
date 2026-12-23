// Catálogo común: mercados, árbol de categorías y productos maestros. Se
// escribe solo desde la empresa principal: se comprueba aquí y, tras
// comprobarlo, la transacción pasa al rol chismoso_global_admin (el único con
// INSERT/UPDATE en estas tablas; un trigger repite la comprobación). El permiso
// de cada ruta está en catalog.controller.ts.
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { tenantOf, type RequestCtx } from '../../core/context/request-context.js';
import { AppError, conflict, forbidden, notFound, unprocessable } from '../../core/errors/app-error.js';
import { assertUuid } from '../../core/iam/iam.service.js';
import { asGlobalAdmin } from '../../core/context/global-admin.js';
import type { TenantTx } from '../../core/prisma/prisma.service.js';
import { TenantDb } from '../../core/prisma/tenant-db.js';
import { comparableQty, parseAttributeSchema, validateAttributes, type AttributeSchema } from './attribute-schema.js';
import type {
  CreateCategorySchema,
  CreateMasterProductSchema,
  MasterProductsQuerySchema,
  UpdateCategorySchema,
  UpdateMasterProductSchema,
  UpdateMarketSchema,
} from './catalog.schemas.js';

const masterInclude = { category: { include: { market: true } } } satisfies Prisma.MasterProductInclude;
type MasterRow = Prisma.MasterProductGetPayload<{ include: typeof masterInclude }>;
type MarketRow = { key: string; name: string; comparableUnit: string; attributeSchema: Prisma.JsonValue };

export const decimal = (d: Prisma.Decimal | null) => (d === null ? null : d.toFixed(4));

export function slugify(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'categoria'
  );
}

/** Pone en cola las altas y cambios de una misma clave hasta el fin de la transacción. */
export async function lockCatalog(tx: TenantTx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`catalogo:${key}`}, 0))`;
}

/** Patrones LIKE (minúsculas, comodines escapados) de cada palabra de la búsqueda. */
export function likeWords(q: string | undefined): string[] {
  return (q ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
}

/** `clave:valor,clave:valor` -> filtros JSON de Prisma (número, booleano o texto). */
export function attributeFilters(attr: string | undefined): Prisma.MasterProductWhereInput[] {
  if (!attr) return [];
  return attr
    .split(',')
    .map((pair) => pair.split(':'))
    .filter(([k, v]) => k && v !== undefined && /^[a-z][a-z0-9_]*$/.test(k.trim()))
    .map(([k, raw]) => {
      const v = raw.trim();
      const value: Prisma.InputJsonValue = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v;
      return { attributes: { path: [k.trim()], equals: value } };
    });
}

@Injectable()
export class CatalogService {
  constructor(private readonly db: TenantDb) {}

  // ---------- Vistas ----------
  marketView(m: MarketRow) {
    return { key: m.key, name: m.name, comparableUnit: m.comparableUnit, attributeSchema: (m.attributeSchema ?? {}) as Record<string, unknown> };
  }

  masterView(p: MasterRow) {
    return {
      id: p.id,
      brand: p.brand,
      model: p.model,
      aliases: p.aliases,
      attributes: (p.attributes ?? {}) as Record<string, unknown>,
      comparableQty: decimal(p.comparableQty),
      comparableUnit: p.category.market.comparableUnit,
      market: { key: p.category.market.key, name: p.category.market.name },
      category: { id: p.category.id, name: p.category.name, path: p.category.path },
      archivedAt: p.archivedAt?.toISOString() ?? null,
    };
  }

  private schemaOf(market: MarketRow): AttributeSchema {
    try {
      return parseAttributeSchema(market.attributeSchema);
    } catch {
      throw conflict('MARKET_SCHEMA_INVALID', `El esquema de atributos del mercado ${market.key} no es válido`);
    }
  }

  /**
   * Escritura en el catálogo maestro: 403 PRINCIPAL_ONLY si la empresa activa
   * no es la principal; si lo es, `fn` corre con el rol chismoso_global_admin
   * y al terminar se vuelve al rol de la app (la auditoría se escribe con él).
   * Los cambios del catálogo común van de uno en uno: lo que `fn` lee ya no cambia
   * hasta que termina la transacción.
   */
  private asCatalogAdmin<T>(ctx: RequestCtx, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const tenant = await tx.tenant.findFirst({ where: { id: tenantId }, select: { isPrincipal: true } });
      if (!tenant?.isPrincipal) throw forbidden('PRINCIPAL_ONLY', 'Solo la empresa principal edita el catálogo maestro');
      await lockCatalog(tx, 'comun');
      return asGlobalAdmin(tx, fn);
    });
  }

  // ---------- Mercados ----------
  async listMarkets(ctx: RequestCtx) {
    const rows = await this.db.run(tenantOf(ctx), (tx) => tx.market.findMany({ where: { archivedAt: null }, orderBy: { name: 'asc' } }));
    return rows.map((m) => this.marketView(m));
  }

  async getMarket(ctx: RequestCtx, key: string) {
    if (!/^[\w-]{1,40}$/.test(key)) throw notFound('Mercado no encontrado');
    const m = await this.db.run(tenantOf(ctx), (tx) => tx.market.findFirst({ where: { key, archivedAt: null } }));
    if (!m) throw notFound('Mercado no encontrado');
    return this.marketView(m);
  }

  async updateMarket(ctx: RequestCtx, key: string, input: z.infer<typeof UpdateMarketSchema>) {
    if (!/^[\w-]{1,40}$/.test(key)) throw notFound('Mercado no encontrado');
    return this.asCatalogAdmin(ctx, async (tx) => {
      const before = await tx.market.findFirst({ where: { key, archivedAt: null } });
      if (!before) throw notFound('Mercado no encontrado');
      const after = await tx.market.update({
        where: { id: before.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.comparableUnit !== undefined ? { comparableUnit: input.comparableUnit } : {}),
          ...(input.attributeSchema !== undefined ? { attributeSchema: input.attributeSchema as Prisma.InputJsonValue } : {}),
        },
      });
      if (input.attributeSchema !== undefined) {
        // La medida comparable sale del esquema: se recalcula en los maestros del mercado.
        const schema = parseAttributeSchema(input.attributeSchema);
        const products = await tx.masterProduct.findMany({ where: { category: { marketId: after.id } }, select: { id: true, attributes: true, comparableQty: true } });
        for (const p of products) {
          const qty = comparableQty(schema, (p.attributes ?? {}) as Record<string, unknown>);
          if (qty !== decimal(p.comparableQty)) await tx.masterProduct.update({ where: { id: p.id }, data: { comparableQty: qty } });
        }
      }
      this.db.describe({ entityType: 'market', entityId: after.id, before: this.marketView(before) as Prisma.InputJsonValue, after: this.marketView(after) as Prisma.InputJsonValue });
      return this.marketView(after);
    });
  }

  // ---------- Categorías ----------
  async listCategories(ctx: RequestCtx, marketKey?: string) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const rows = await tx.category.findMany({
        where: { archivedAt: null, market: { archivedAt: null, ...(marketKey ? { key: marketKey } : {}) } },
        include: { market: { select: { key: true } }, _count: { select: { products: { where: { archivedAt: null } } } } },
        orderBy: { path: 'asc' },
      });
      return rows.map((c) => ({
        id: c.id,
        marketKey: c.market.key,
        parentId: c.parentId,
        name: c.name,
        path: c.path,
        depth: c.path.split('/').length - 2,
        productCount: c._count.products,
      }));
    });
  }

  private categoryView(c: { id: string; parentId: string | null; name: string; path: string; archivedAt: Date | null }) {
    return { id: c.id, parentId: c.parentId, name: c.name, path: c.path, archivedAt: c.archivedAt?.toISOString() ?? null };
  }

  /** Dos categorías del mismo nivel no se llaman igual, aunque cambien las mayúsculas. */
  private async assertSiblingNameFree(tx: TenantTx, marketId: string, parentId: string | null, name: string, exceptId?: string) {
    const siblings = await tx.category.findMany({ where: { marketId, parentId, archivedAt: null }, select: { id: true, name: true } });
    const key = (n: string) => n.normalize('NFC').toLowerCase();
    if (siblings.some((c) => c.id !== exceptId && key(c.name) === key(name))) {
      throw conflict('CATEGORY_EXISTS', 'Ya existe una categoría con ese nombre en ese nivel');
    }
  }

  async createCategory(ctx: RequestCtx, input: z.infer<typeof CreateCategorySchema>) {
    return this.asCatalogAdmin(ctx, async (tx) => {
      const market = await tx.market.findFirst({ where: { key: input.marketKey, archivedAt: null } });
      if (!market) throw unprocessable('MARKET_INVALID', 'El mercado no existe');
      let parent: { id: string; path: string } | null = null;
      if (input.parentId) {
        parent = await tx.category.findFirst({ where: { id: input.parentId, marketId: market.id, archivedAt: null }, select: { id: true, path: true } });
        if (!parent) throw unprocessable('CATEGORY_PARENT_INVALID', 'La categoría padre no existe en ese mercado');
      }
      await this.assertSiblingNameFree(tx, market.id, parent?.id ?? null, input.name);
      const path = `${parent ? parent.path : market.key}/${input.slug ?? slugify(input.name)}`;
      const existing = await tx.category.findUnique({ where: { path } });
      if (existing && !existing.archivedAt) {
        // Al renombrar no cambia la ruta: el nombre está libre, pero la ruta que le toca no.
        throw conflict('CATEGORY_EXISTS', `La ruta ${path} ya es de la categoría «${existing.name}»: usa otro nombre u otro identificador (slug)`);
      }
      if (existing && !ctx.permissions.has('catalogo.maestro')) {
        throw conflict('CATEGORY_ARCHIVED', `«${existing.name}» está archivada: solo puede recuperarla quien administra el catálogo común. Usa otro nombre o pídeselo`);
      }
      // Una categoría archivada con la misma ruta se recupera en lugar de duplicarse.
      const created = existing
        ? await tx.category.update({ where: { id: existing.id }, data: { name: input.name, archivedAt: null } })
        : await tx.category.create({ data: { marketId: market.id, parentId: parent?.id ?? null, name: input.name, path } });
      this.db.describe({ entityType: 'category', entityId: created.id, before: existing ? this.categoryView(existing) : null, after: this.categoryView(created) });
      return { id: created.id, marketKey: market.key, parentId: created.parentId, name: created.name, path: created.path, depth: path.split('/').length - 2, productCount: 0 };
    });
  }

  async updateCategory(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateCategorySchema>) {
    assertUuid(id);
    return this.asCatalogAdmin(ctx, async (tx) => {
      const before = await tx.category.findFirst({ where: { id, archivedAt: null }, include: { market: { select: { key: true } } } });
      if (!before) throw notFound('Categoría no encontrada');
      await this.assertSiblingNameFree(tx, before.marketId, before.parentId, input.name, id);
      const after = await tx.category.update({ where: { id }, data: { name: input.name } });
      const count = await tx.masterProduct.count({ where: { categoryId: id, archivedAt: null } });
      this.db.describe({ entityType: 'category', entityId: id, before: this.categoryView(before), after: this.categoryView(after) });
      return { id, marketKey: before.market.key, parentId: after.parentId, name: after.name, path: after.path, depth: after.path.split('/').length - 2, productCount: count };
    });
  }

  /** Archiva la categoría y sus descendientes; 409 si alguna tiene productos. */
  async archiveCategory(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.asCatalogAdmin(ctx, async (tx) => {
      const cat = await tx.category.findFirst({ where: { id, archivedAt: null } });
      if (!cat) throw notFound('Categoría no encontrada');
      const subtree: Prisma.CategoryWhereInput = { OR: [{ id }, { path: { startsWith: `${cat.path}/` } }] };
      const products = await tx.masterProduct.count({ where: { archivedAt: null, category: subtree } });
      if (products > 0) throw conflict('CATEGORY_HAS_PRODUCTS', `La categoría tiene ${products} productos: muévelos o archívalos antes`);
      const now = new Date();
      const archived = await tx.category.updateMany({ where: { archivedAt: null, ...subtree }, data: { archivedAt: now } });
      this.db.describe({ entityType: 'category', entityId: id, before: this.categoryView(cat), after: { ...this.categoryView(cat), archivedAt: now.toISOString(), archivedCount: archived.count } });
      return { ok: true as const };
    });
  }

  // ---------- Productos maestros ----------
  async categorySubtree(tx: TenantTx, categoryId: string): Promise<Prisma.CategoryWhereInput> {
    const cat = await tx.category.findFirst({ where: { id: categoryId }, select: { path: true } });
    if (!cat) return { id: categoryId };
    return { OR: [{ id: categoryId }, { path: { startsWith: `${cat.path}/` } }] };
  }

  async listMasterProducts(ctx: RequestCtx, q: z.infer<typeof MasterProductsQuerySchema>) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const words = likeWords(q.q);
      if (words.length > 0) return this.searchMasterProducts(tx, q, words);
      const categoryWhere: Prisma.CategoryWhereInput = {
        ...(q.market ? { market: { key: q.market } } : {}),
        ...(q.category ? await this.categorySubtree(tx, q.category) : {}),
      };
      const where: Prisma.MasterProductWhereInput = {
        archivedAt: null,
        ...(Object.keys(categoryWhere).length ? { category: categoryWhere } : {}),
        AND: attributeFilters(q.attr),
      };
      const [items, total] = await Promise.all([
        tx.masterProduct.findMany({ where, include: masterInclude, orderBy: [{ brand: 'asc' }, { model: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
        tx.masterProduct.count({ where }),
      ]);
      return { items: items.map((p) => this.masterView(p)), total, page: q.page, pageSize: q.pageSize };
    });
  }

  /**
   * Búsqueda por texto en SQL: un LIKE por palabra sobre catalog_search_text
   * (índice GIN de trigramas) junto con los demás filtros, paginado y con el
   * total exacto en la misma condición.
   */
  private async searchMasterProducts(tx: TenantTx, q: z.infer<typeof MasterProductsQuerySchema>, words: string[]) {
    const conds: Prisma.Sql[] = [Prisma.sql`mp.archived_at IS NULL`];
    for (const w of words) conds.push(Prisma.sql`public.catalog_search_text(mp.brand, mp.model, mp.aliases) LIKE ${w}`);
    if (q.market) conds.push(Prisma.sql`m.key = ${q.market}`);
    if (q.category) {
      const cat = await tx.category.findFirst({ where: { id: q.category }, select: { path: true } });
      conds.push(cat ? Prisma.sql`(c.id = ${q.category}::uuid OR c.path LIKE ${`${cat.path.replace(/[\\%_]/g, (x) => `\\${x}`)}/%`})` : Prisma.sql`c.id = ${q.category}::uuid`);
    }
    for (const f of attributeFilters(q.attr)) {
      const { path, equals } = (f.attributes as { path: string[]; equals: Prisma.InputJsonValue });
      conds.push(Prisma.sql`mp.attributes -> ${path[0]} = ${JSON.stringify(equals)}::jsonb`);
    }
    const where = Prisma.join(conds, ' AND ');
    const from = Prisma.sql`FROM master_product mp JOIN category c ON c.id = mp.category_id JOIN market m ON m.id = c.market_id WHERE ${where}`;
    const [page, [{ total }]] = await Promise.all([
      tx.$queryRaw<{ id: string }[]>`SELECT mp.id ${from} ORDER BY mp.brand, mp.model, mp.id LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      tx.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`,
    ]);
    const ids = page.map((r) => r.id);
    const rows = await tx.masterProduct.findMany({ where: { id: { in: ids } }, include: masterInclude });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = ids.map((id) => byId.get(id)).filter((r): r is MasterRow => Boolean(r));
    return { items: items.map((p) => this.masterView(p)), total, page: q.page, pageSize: q.pageSize };
  }

  async getMasterProduct(ctx: RequestCtx, id: string) {
    assertUuid(id);
    const p = await this.db.run(tenantOf(ctx), (tx) => tx.masterProduct.findFirst({ where: { id }, include: masterInclude }));
    if (!p) throw notFound('Producto maestro no encontrado');
    return this.masterView(p);
  }

  private async checkedAttributes(tx: TenantTx, categoryId: string, attributes: unknown) {
    const category = await tx.category.findFirst({ where: { id: categoryId, archivedAt: null }, include: { market: true } });
    if (!category) throw unprocessable('CATEGORY_INVALID', 'La categoría no existe', { fieldErrors: { categoryId: ['La categoría no existe'] } });
    const schema = this.schemaOf(category.market);
    const check = validateAttributes(schema, attributes);
    if (!check.ok) {
      throw unprocessable('ATTRIBUTES_INVALID', `Atributos no válidos para el mercado ${category.market.name}: ${Object.keys(check.fieldErrors).join(', ')}`, {
        fieldErrors: Object.fromEntries(Object.entries(check.fieldErrors).map(([k, v]) => [`attributes.${k}`, v])),
      });
    }
    const qty = comparableQty(schema, check.data);
    if (qty !== null && new Prisma.Decimal(qty).greaterThan('99999999999999.9999')) {
      throw unprocessable('ATTRIBUTES_INVALID', 'La medida comparable es demasiado grande', { fieldErrors: { [`attributes.${schema['x-comparable']}`]: ['Valor demasiado grande'] } });
    }
    return { attributes: check.data as Prisma.InputJsonValue, comparableQty: qty };
  }

  private async assertBrandModelFree(tx: TenantTx, brand: string, model: string, exceptId?: string) {
    // En SQL: el `equals` insensible de Prisma es un ILIKE y tomaría «_» y «%» por comodines.
    const [dup] = await tx.$queryRaw<{ id: string; brand: string; model: string; archived: boolean }[]>`
      SELECT id, brand, model, archived_at IS NOT NULL AS archived FROM master_product
       WHERE upper(brand) = upper(${brand}) AND upper(model) = upper(${model}) AND id IS DISTINCT FROM ${exceptId ?? null}::uuid LIMIT 1`;
    if (dup) {
      throw new AppError(409, 'MASTER_EXISTS', `Ya existe el producto maestro ${dup.brand} ${dup.model}${dup.archived ? ' (archivado)' : ''}`, { masterProductId: dup.id, archived: dup.archived });
    }
  }

  async createMasterProduct(ctx: RequestCtx, input: z.infer<typeof CreateMasterProductSchema>) {
    return this.asCatalogAdmin(ctx, async (tx) => {
      const checked = await this.checkedAttributes(tx, input.categoryId, input.attributes);
      await this.assertBrandModelFree(tx, input.brand, input.model);
      const created = await tx.masterProduct.create({
        data: { categoryId: input.categoryId, brand: input.brand, model: input.model, aliases: [...new Set(input.aliases)], ...checked },
        include: masterInclude,
      });
      const view = this.masterView(created);
      this.db.describe({ entityType: 'master_product', entityId: created.id, before: null, after: view as Prisma.InputJsonValue });
      return view;
    });
  }

  async updateMasterProduct(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateMasterProductSchema>) {
    assertUuid(id);
    return this.asCatalogAdmin(ctx, async (tx) => {
      const before = await tx.masterProduct.findFirst({ where: { id }, include: masterInclude });
      if (!before) throw notFound('Producto maestro no encontrado');
      const brand = input.brand ?? before.brand;
      const model = input.model ?? before.model;
      if (input.brand !== undefined || input.model !== undefined) await this.assertBrandModelFree(tx, brand, model, id);
      // Solo lo que viene en la petición.
      const data: Prisma.MasterProductUncheckedUpdateInput = {};
      if (input.brand !== undefined) data.brand = input.brand;
      if (input.model !== undefined) data.model = input.model;
      if (input.aliases !== undefined) data.aliases = [...new Set(input.aliases)];
      if (input.categoryId !== undefined || input.attributes !== undefined || (input.archived === false && before.archivedAt)) {
        const categoryId = input.categoryId ?? before.categoryId;
        const checked = await this.checkedAttributes(tx, categoryId, input.attributes ?? before.attributes);
        data.comparableQty = checked.comparableQty;
        if (input.categoryId !== undefined) data.categoryId = categoryId;
        if (input.attributes !== undefined) data.attributes = checked.attributes;
      }
      if (input.archived !== undefined) data.archivedAt = input.archived ? (before.archivedAt ?? new Date()) : null;
      const after = await tx.masterProduct.update({ where: { id }, data, include: masterInclude });
      const view = this.masterView(after);
      this.db.describe({ entityType: 'master_product', entityId: id, before: this.masterView(before) as Prisma.InputJsonValue, after: view as Prisma.InputJsonValue });
      return view;
    });
  }
}
