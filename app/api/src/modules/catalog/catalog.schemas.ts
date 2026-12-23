// Contratos (Zod -> OpenAPI) del catálogo: mercados, categorías, productos
// maestros comunes, SKU de la empresa e importación. Cantidades: Decimal(18,4)
// como texto (nunca float). Sin costos ni precios de compra.
import { z } from 'zod';
import { AttributeSchemaDefinition, NO_CONTROL } from './attribute-schema.js';

/** Entrada decimal no negativa: hasta 14 enteros y 4 decimales, como texto. */
export const DecimalInput = z.string().trim().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Número con hasta 4 decimales, como texto (p. ej. "12.5")');
const Decimal = z.string().describe('Decimal(18,4) como texto');

/** Texto obligatorio de una línea. */
const Text = (min: number, max: number) => z.string().trim().min(min).max(max).regex(...NO_CONTROL);
/** Texto de un filtro de la consulta. */
const Filter = (max: number) => z.string().trim().max(max).regex(...NO_CONTROL).optional();

const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');
const Page = { total: z.number().int(), page: z.number().int(), pageSize: z.number().int() };
const PageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};

// ---------- Mercados ----------
export const MarketSchema = z.object({
  key: z.string(),
  name: z.string(),
  comparableUnit: z.string(),
  attributeSchema: z.record(z.string(), z.unknown()),
});
export const MarketsSchema = z.array(MarketSchema);
export const UpdateMarketSchema = z
  .object({
    name: Text(2, 80).optional(),
    comparableUnit: Text(1, 30).optional(),
    attributeSchema: AttributeSchemaDefinition.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Indica al menos un campo');

// ---------- Categorías ----------
export const CategorySchema = z.object({
  id: z.string(),
  marketKey: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  path: z.string(),
  depth: z.number().int(),
  productCount: z.number().int(),
});
/** Árbol en orden de `path` (padre antes que hijos); `parentId` lo enlaza. */
export const CategoriesSchema = z.array(CategorySchema);
export const CategoriesQuerySchema = z.object({ market: Filter(40) });
export const CreateCategorySchema = z
  .object({
    marketKey: Text(1, 40),
    parentId: z.uuid().nullable().optional(),
    name: Text(2, 80),
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Solo minúsculas, números y guiones').max(40).optional(),
  })
  .strict();
export const UpdateCategorySchema = z.object({ name: Text(2, 80) }).strict();

// ---------- Productos maestros ----------
const MasterRef = z.object({ id: z.string(), brand: z.string(), model: z.string(), comparableQty: Decimal.nullable(), comparableUnit: z.string() });
export const MasterProductSchema = z.object({
  id: z.string(),
  brand: z.string(),
  model: z.string(),
  aliases: z.array(z.string()),
  attributes: z.record(z.string(), z.unknown()),
  comparableQty: Decimal.nullable(),
  comparableUnit: z.string(),
  market: z.object({ key: z.string(), name: z.string() }),
  category: z.object({ id: z.string(), name: z.string(), path: z.string() }),
  archivedAt: z.string().nullable(),
});
export const MasterProductsPageSchema = z.object({ items: z.array(MasterProductSchema), ...Page });
export const MasterProductsQuerySchema = z.object({
  q: Filter(100),
  market: Filter(40),
  category: z.uuid().optional(),
  /** Filtro por atributos: `clave:valor` separados por comas (p. ej. `potencia_w:550,color:negro`). */
  attr: Filter(300),
  ...PageQuery,
});
const Aliases = z.array(Text(1, 120)).max(30);
export const CreateMasterProductSchema = z
  .object({
    categoryId: z.uuid(),
    brand: Text(1, 80),
    model: Text(1, 120),
    aliases: Aliases.default([]),
    attributes: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export const UpdateMasterProductSchema = z
  .object({
    categoryId: z.uuid().optional(),
    brand: Text(1, 80).optional(),
    model: Text(1, 120).optional(),
    aliases: Aliases.optional(),
    attributes: z.record(z.string(), z.unknown()).optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Indica al menos un campo');

// ---------- SKU de la empresa ----------
export const TenantProductSchema = z.object({
  id: z.string(),
  sku: z.string(),
  name: z.string(),
  stockOnHand: Decimal,
  master: MasterRef.extend({ marketKey: z.string(), categoryPath: z.string() }).nullable(),
  /** Lo que dice TioDomin; null = no está unido a la tienda. Con él, `stockOnHand` es solo lo escrito a mano. */
  store: z
    .object({
      presence: z.enum(['VISIBLE', 'OCULTO', 'SIN_CONFIRMAR', 'RETIRADO']),
      day: z.string().nullable().describe('Día de la última lectura, YYYY-MM-DD'),
      stock: z.object({ state: z.enum(['HAY', 'NO_HAY', 'SIN_CONFIRMAR']), quantity: Decimal.nullable() }),
    })
    .nullable(),
  archivedAt: z.string().nullable(),
});
export const TenantProductsPageSchema = z.object({ items: z.array(TenantProductSchema), ...Page });
export const ProductsQuerySchema = z.object({
  q: Filter(100),
  market: Filter(40),
  category: z.uuid().optional(),
  /** Solo los archivados; sin él, solo los que están en uso. */
  archived: boolQuery.optional(),
  ...PageQuery,
});
/** Un SKU sin caracteres invisibles (espacio de ancho cero…) ni espacios de más: con ellos parecería el mismo y sería otro. */
export const cleanSku = (sku: string) => sku.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();
const Sku = z.string().trim().regex(...NO_CONTROL).overwrite(cleanSku).min(1).max(64);
export const CreateProductSchema = z
  .object({
    sku: Sku,
    name: Text(1, 300),
    stockOnHand: DecimalInput.default('0'),
    masterProductId: z.uuid().nullable().optional(),
  })
  .strict();
export const UpdateProductSchema = z
  .object({
    sku: Sku.optional(),
    name: Text(1, 300).optional(),
    stockOnHand: DecimalInput.optional(),
    masterProductId: z.uuid().nullable().optional(),
    /** Solo para recuperar un producto archivado; se archiva con DELETE. */
    archived: z.literal(false).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Indica al menos un campo');

// ---------- Importación ----------
export const ImportMatchSchema = z.object({
  masterProductId: z.string(),
  brand: z.string(),
  model: z.string(),
  by: z.enum(['marca+modelo', 'alias']),
});
export const ImportPreviewSchema = z.object({
  previewId: z.string(),
  fileName: z.string(),
  sheet: z.string(),
  headerRow: z.number().int(),
  columns: z.object({ name: z.string(), sku: z.string().optional(), stock: z.string().optional() }),
  total: z.number().int(),
  valid: z.number().int(),
  invalid: z.number().int(),
  expiresAt: z.string(),
  rows: z.array(
    z.object({
      row: z.number().int(),
      sku: z.string(),
      name: z.string(),
      stockOnHand: Decimal,
      skuGenerated: z.boolean(),
      errors: z.array(z.string()),
      match: ImportMatchSchema.nullable(),
    }),
  ),
});
export const ImportCommitSchema = z
  .object({
    previewId: z.uuid(),
    /** Enlazar cada SKU con el maestro sugerido (por defecto sí). */
    applyMatches: z.boolean().default(true),
  })
  .strict();
export const ImportResultSchema = z.object({ created: z.number().int(), matched: z.number().int(), skipped: z.number().int() });
export const OkSchema = z.object({ ok: z.literal(true) });
