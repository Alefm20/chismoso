// Contratos (Zod -> OpenAPI) de /store. Importes y cantidades: decimales como
// texto, null = no se sabe. Sin la dirección de la tienda ni su cuenta.
import { z } from 'zod';
import { NO_CONTROL } from '../catalog/attribute-schema.js';
import { SOLD_NOTES } from './store-snapshot.js';

const Decimal = z.string().describe('Decimal(18,4) como texto').nullable();
const Day = z.string().describe('YYYY-MM-DD, día de Cuba');
const Instant = z.string().describe('ISO 8601');
const ReadState = z.enum(['COMPLETA', 'PARCIAL', 'SIN_CONFIGURAR']).nullable();

export const RunSchema = z.object({
  id: z.string(),
  status: z.enum(['EN_CURSO', 'COMPLETADA', 'FALLIDA']),
  /** Pedida, pero el trabajador aún no la ha empezado. */
  queued: z.boolean(),
  startedAt: Instant,
  endedAt: Instant.nullable(),
  productsSeen: z.number().int(),
  catalogState: ReadState,
  inventoryState: ReadState,
  errors: z.array(z.object({ stage: z.string(), code: z.string(), message: z.string() })),
});

export const StatusSchema = z.object({
  state: z.enum(['SIN_CONFIGURAR', 'CONFIGURACION_INVALIDA', 'SIN_LEER', 'CONECTADA', 'CON_ERROR']),
  configurationError: z.string().nullable(),
  /** Sin cuenta no hay existencias ni vendidos. */
  hasAccount: z.boolean(),
  currency: z.string().nullable(),
  lastSyncAt: Instant.nullable(),
  lastError: z.string().nullable(),
  running: RunSchema.nullable(),
  lastRun: RunSchema.nullable(),
  /** Día de la primera foto. */
  historySince: Day.nullable(),
  products: z.object({
    total: z.number().int(),
    unlinked: z.number().int(),
    /** De los que están sin unir, los que se parecen a uno nuestro y esperan a que una persona decida. */
    pending: z.number().int(),
    /** Productos nuestros que creó la última lectura; null si falló o no se sabe. */
    createdLastRun: z.number().int().nullable(),
  }),
});

export const PhotoSchema = z.object({
  day: Day,
  /** Cuándo empezó la última lectura que tocó esta foto. */
  readAt: Instant.nullable(),
  currency: z.string().nullable(),
  /** Precio normal, sin oferta. */
  price: Decimal,
  /** Lo que se paga. null si hay rango o no es fiable. */
  salePrice: Decimal,
  priceFrom: Decimal,
  priceTo: Decimal,
  priceUsd: Decimal,
  salePriceUsd: Decimal,
  priceFromUsd: Decimal,
  priceToUsd: Decimal,
  rate: z.string().nullable(),
  /** Puede ser anterior a `day`: es la última tasa que había. */
  rateDate: Day.nullable(),
  rateSeries: z.string().nullable(),
  available: z.boolean().nullable(),
  stock: Decimal,
  /** Total acumulado de la tienda. */
  sold: Decimal,
  /** Vendidos desde la foto del día anterior; null si no se puede saber. */
  soldInDay: Decimal,
  soldNote: z.enum(SOLD_NOTES).nullable(),
  warnings: z.array(z.string()),
});

/**
 * - RETIRADO: un catálogo completo ya no lo trae (nunca un combo).
 * - OCULTO: la tienda lo tiene y no lo enseña.
 * - SIN_CONFIRMAR: la última lectura no llegó a él, o es un combo ausente.
 */
export const PRESENCES = ['VISIBLE', 'OCULTO', 'SIN_CONFIRMAR', 'RETIRADO'] as const;

/**
 * Existencias en la última foto:
 * - CON_EXISTENCIAS: hay cantidad, o la tienda lo da por disponible sin decir cuánta.
 * - SIN_EXISTENCIAS: la tienda da un 0 que se puede creer (o menos).
 * - SIN_CONFIRMAR: todo lo demás. No se sabe o es dudoso, y nunca se cuenta como 0.
 */
export const STOCK_STATES = ['CON_EXISTENCIAS', 'SIN_EXISTENCIAS', 'SIN_CONFIRMAR'] as const;

export const StoreProductSchema = z.object({
  id: z.string(),
  externalId: z.string(),
  kind: z.enum(['product', 'combo']),
  name: z.string(),
  slug: z.string().nullable(),
  sku: z.string().nullable(),
  brand: z.string().nullable(),
  categories: z.array(z.string()),
  hasVariants: z.boolean().nullable(),
  presence: z.enum(PRESENCES),
  hiddenAt: Instant.nullable(),
  firstSeenAt: Instant,
  lastSeenAt: Instant,
  /** Nuestro producto; null = sin unir. */
  product: z.object({ id: z.string(), sku: z.string(), name: z.string(), archived: z.boolean() }).nullable(),
  /** Solo sin unir: la confirma una persona con PUT …/link. */
  suggestion: z.object({ id: z.string(), sku: z.string(), name: z.string(), reason: z.enum(['SKU', 'NOMBRE']), score: z.number() }).nullable(),
  /** La lectura no lo creó porque se parece a este nuestro. Es el mismo: PUT …/link. Es otro: POST …/product. */
  pending: z.object({ id: z.string(), sku: z.string(), name: z.string(), archived: z.boolean() }).nullable(),
  latest: PhotoSchema.nullable(),
});

export const ProductsPageSchema = z.object({ items: z.array(StoreProductSchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });
export const ProductsQuerySchema = z.object({
  /** Palabras del nombre, el sku o la marca. */
  q: z.string().trim().max(100).regex(...NO_CONTROL).optional(),
  linked: z.enum(['true', 'false']).optional(),
  presence: z.enum(PRESENCES).optional(),
  stock: z.enum(STOCK_STATES).optional().describe('Existencias en la última lectura guardada. SIN_CONFIRMAR: no se sabe o es dudoso; nunca cuenta como 0'),
  /** Solo los que esperan a que una persona diga si son uno de los nuestros. */
  pending: z.enum(['true']).optional(),
  /** Los de la tienda unidos a este producto nuestro. */
  productId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const HistoryQuerySchema = z.object({
  /** Hacia atrás desde hoy, en hora de Cuba. */
  days: z.coerce.number().int().min(1).max(365).default(30),
});
/** Del día más antiguo al más nuevo; los días sin foto no aparecen. */
export const HistorySchema = z.object({ product: StoreProductSchema, photos: z.array(PhotoSchema) });

export const LinkSchema = z.object({ productId: z.uuid() }).strict();
