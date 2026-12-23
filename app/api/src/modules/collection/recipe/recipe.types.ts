import type { z } from 'zod';
import type { FIELD_NAMES, recipeSchema, TRANSFORMS } from './recipe.schema.js';

export type Recipe = z.infer<typeof recipeSchema>;
export type FieldName = (typeof FIELD_NAMES)[number];
export type Transform = (typeof TRANSFORMS)[number];
export type FieldSource = Recipe['fields']['title'];

/** Página ya leída. `url` es la final, tras redirecciones. */
export interface PageResult {
  url: string;
  status: number;
  html: string;
}

/** Lector seguro inyectado: aplica robots.txt, direcciones privadas y tamaño. */
export interface PageReader {
  readPage(url: string): Promise<PageResult>;
}

export type Availability = 'IN_STOCK' | 'OUT_OF_STOCK' | 'PREORDER';
export type Condition = 'NEW' | 'USED' | 'REFURBISHED';

export interface FieldError {
  field: FieldName;
  code:
    | 'REQUIRED_MISSING'
    | 'AMBIGUOUS'
    | 'INVALID'
    | 'OUT_OF_RANGE'
    | 'CURRENCY_CONFLICT'; // la página dice otra moneda
  message: string;
}

export interface CollectedItem {
  /** Estable entre ejecuciones: sku o, si no hay, `url` sin protocolo, www. ni barra final propios. */
  externalId: string;
  identifiedBy: 'sku' | 'url';
  /** Ficha del producto sin seguimiento; sin enlace, la del listado. */
  url: string;
  /** Página de la que salieron los datos. */
  sourceUrl: string;
  categoryKey: string | null;
  capturedAt: string;
  title: string | null;
  /** Texto decimal canónico («1234.5»), nunca un número. */
  price: string | null;
  currency: string | null;
  sku: string | null;
  brand: string | null;
  availability: Availability | null;
  condition: Condition | null;
  seller: string | null;
  /** Texto original de cada campo encontrado. */
  raw: Partial<Record<FieldName, string>>;
  errors: FieldError[];
}

export interface PageVisit {
  url: string;
  finalUrl: string | null;
  status: number | null;
  categoryKey: string | null;
}

export type RunErrorCode =
  | 'UNAVAILABLE' // Maxun sin configurar, caído o contestando mal
  | 'UNCONFIRMED_END' // con navegador, no consta que el listado haya terminado
  | 'OFF_SITE'
  | 'ROBOTS'
  | 'BLOCKED'
  | 'HTTP'
  | 'READ_FAILED'
  | 'PARSE'
  | 'NO_ITEMS'
  | 'NO_ID'
  | 'INCOMPLETE_ITEM' // con navegador, le falta un campo obligatorio: no se guarda
  | 'BAD_SKU' // sku ambiguo o no válido: el producto se descarta
  | 'ID_CONFLICT' // un identificador con datos distintos: se descartan todos
  | 'URL_MISMATCH' // la ficha describe el producto de otra URL
  | 'REDIRECT' // la ficha pedida lleva a otra página que no sirve
  | 'TOO_MANY_SKIPPED'
  | 'MIN_ITEMS';

export interface RunError {
  code: RunErrorCode;
  message: string;
  url: string | null;
}

export type StopReason =
  | 'COMPLETED'
  | 'MAX_PAGES'
  | 'MAX_MINUTES'
  | 'ABORTED'
  | 'BLOCKED'
  | 'SITE_DOWN'
  | 'UNAVAILABLE';

/**
 * Producto que está en el sitio pero no se pudo leer con seguridad. Que falte
 * en `items` no significa que se haya retirado.
 */
export interface SkippedProduct {
  url: string;
  externalId?: string;
  categoryKey: string | null;
  reason: RunErrorCode;
}

export interface CategoryStatus {
  /** `null`: productos sin categoría conocida. */
  categoryKey: string | null;
  complete: boolean;
}

export interface RunStats {
  startedAt: string;
  finishedAt: string;
  stopReason: StopReason;
  /**
   * Se leyeron todas las páginas y categorías. Los productos sueltos que no
   * se pudieron leer están en `skipped` y no cambian este valor si son pocos. Solo una ejecución completa puede contar
   * para retirar una oferta que no apareció (RULE-021).
   */
  complete: boolean;
  /** Igual que `complete`, por categoría; útil si la ejecución se cortó. */
  categories: CategoryStatus[];
  pagesRead: number;
  itemsFound: number;
  itemsWithErrors: number;
  duplicates: number;
}

export interface RunResult {
  items: CollectedItem[];
  pages: PageVisit[];
  errors: RunError[];
  skipped: SkippedProduct[];
  stats: RunStats;
}

export interface RunDeps {
  reader: PageReader;
  now?: () => number;
  signal?: AbortSignal;
  /** Espera entre páginas; los tests inyectan una inmediata. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}
