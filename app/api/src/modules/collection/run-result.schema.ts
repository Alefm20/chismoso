// Lo que devuelve el proceso que lee una web. Sale de contenido ajeno: se comprueba
// entero antes de usar un solo dato, y si algo no encaja se descarta la lectura.
import { z } from 'zod';
import { FIELD_NAMES } from './recipe/recipe.schema.js';
import { parseWebUrl, sameSite } from './recipe/site-url.js';

/** El motor corta los textos en 4.000 caracteres. */
const Text = z.string().max(4100);
const Url = z.string().max(4000).refine((v) => parseWebUrl(v) !== undefined, 'no es una URL web');
const Category = z.string().max(120).nullable();
const Count = z.int().min(0).max(1_000_000);
const Instant = z.iso.datetime();

export const RUN_ERROR_CODES = [
  'UNAVAILABLE', 'UNCONFIRMED_END', 'OFF_SITE', 'ROBOTS', 'BLOCKED', 'HTTP', 'READ_FAILED', 'PARSE', 'NO_ITEMS', 'NO_ID',
  'INCOMPLETE_ITEM', 'BAD_SKU', 'ID_CONFLICT', 'URL_MISMATCH', 'REDIRECT', 'TOO_MANY_SKIPPED', 'MIN_ITEMS',
] as const;
const Code = z.enum(RUN_ERROR_CODES);

const ItemSchema = z.strictObject({
  externalId: z.string().min(1).max(4000),
  identifiedBy: z.enum(['sku', 'url']),
  url: Url,
  sourceUrl: Url,
  categoryKey: Category,
  capturedAt: Instant,
  title: Text.nullable(),
  price: z.string().max(60).regex(/^\d+(\.\d+)?$/).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  sku: Text.nullable(),
  brand: Text.nullable(),
  availability: z.enum(['IN_STOCK', 'OUT_OF_STOCK', 'PREORDER']).nullable(),
  condition: z.enum(['NEW', 'USED', 'REFURBISHED']).nullable(),
  seller: Text.nullable(),
  raw: z.partialRecord(z.enum(FIELD_NAMES), Text),
  errors: z
    .array(z.strictObject({
      field: z.enum(FIELD_NAMES),
      code: z.enum(['REQUIRED_MISSING', 'AMBIGUOUS', 'INVALID', 'OUT_OF_RANGE', 'CURRENCY_CONFLICT']),
      message: Text,
    }))
    .max(50),
});

const ReadingSchema = z.strictObject({
  items: z.array(ItemSchema).max(100_000),
  errors: z.array(z.strictObject({ code: Code, message: Text, url: z.string().max(4000).nullable() })).max(300),
  skipped: z.array(z.strictObject({ url: Url, externalId: z.string().max(4000).optional(), categoryKey: Category, reason: Code })).max(100_000),
  stats: z.strictObject({
    startedAt: Instant,
    finishedAt: Instant,
    stopReason: z.enum(['COMPLETED', 'MAX_PAGES', 'MAX_MINUTES', 'ABORTED', 'BLOCKED', 'SITE_DOWN', 'UNAVAILABLE']),
    complete: z.boolean(),
    categories: z.array(z.strictObject({ categoryKey: Category, complete: z.boolean() })).max(200),
    pagesRead: Count,
    itemsFound: Count,
    itemsWithErrors: Count,
    duplicates: Count,
  }),
});

/** Resultado del motor sin la lista de páginas visitadas: solo hace falta cuántas. */
export type RecipeReading = z.infer<typeof ReadingSchema>;
export type ReadItem = RecipeReading['items'][number];

/** Null si algo no tiene la forma acordada, se contradice o sale del sitio de la receta. */
export function parseReading(value: unknown, siteUrl: string): RecipeReading | null {
  const parsed = ReadingSchema.safeParse(value);
  if (!parsed.success) return null;
  const { items, stats } = parsed.data;
  const onSite = (url: string) => sameSite(new URL(url), siteUrl);
  if (!items.every((i) => onSite(i.url) && onSite(i.sourceUrl))) return null;
  if (stats.itemsFound !== items.length || new Set(items.map((i) => i.externalId)).size !== items.length) return null;
  if (stats.complete && stats.stopReason !== 'COMPLETED') return null;
  return parsed.data;
}
