// Contratos (Zod -> OpenAPI) de los canales que se leen solos y de sus ejecuciones.
import { z } from 'zod';
import { ChannelSchema } from '../market/market.schemas.js';
import { PageDigestSchema } from './authoring/page-digest.js';

const Health = z.enum(['OK', 'DEGRADADO', 'ROTO']);
const RunStatus = z.enum(['EN_CURSO', 'COMPLETADA', 'FALLIDA', 'CANCELADA']);
const Count = z.number().int();
const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const RunSchema = z.object({
  id: z.string(),
  channel: z.object({ id: z.string(), name: z.string() }),
  status: RunStatus,
  queued: z.boolean().describe('Pedida y todavía sin empezar'),
  scheduledFor: z.string().nullable().describe('Día de la lectura diaria (YYYY-MM-DD, Cuba); null si la pidió alguien'),
  requestedBy: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  recipeVersion: Count.nullable(),
  pagesVisited: Count,
  itemsExtracted: Count,
  itemsWithoutPrice: Count,
  summary: z
    .object({
      stopReason: z.string(),
      complete: z.boolean().describe('Se leyó todo: solo entonces lo que falta puede contar como ausencia'),
      health: Health.nullable(),
      newOffers: Count,
      priceChanges: Count.describe('Líneas nuevas en el historial de precios'),
      absences: z.object({
        counted: z.boolean(),
        reason: z.string().nullable().describe('Por qué no se contaron: INCOMPLETE, OFF_SITE, NO_PREVIOUS o FEWER_ITEMS'),
        absent: Count,
        retired: Count.describe('Ofertas que dejaron de estar disponibles por no verse en tres lecturas'),
      }),
    })
    .nullable(),
  errors: z.array(z.object({ code: z.string(), message: z.string(), url: z.string().nullable(), status: Count.optional() })),
});
export const RunsPageSchema = z.object({ items: z.array(RunSchema), total: Count, page: Count, pageSize: Count });
export const RunsQuerySchema = z.object({
  channel: z.uuid().optional(),
  status: RunStatus.optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Lo de siempre (S6-A) y lo de la lectura diaria. */
export const CollectionChannelSchema = ChannelSchema.extend({
  dailyHour: Count.nullable().describe('Hora de Cuba (0-23); null: no se lee sola'),
  method: z.string().nullable(),
  recipeVersion: Count.nullable().describe('Receta aprobada y activa; null: no hay ninguna'),
  recipePending: z.boolean().nullable().describe('Hay una receta probada que espera aprobación; null: sin estrategias.ver'),
  nextRunAt: z.string().nullable(),
  lastRun: RunSchema.pick({ id: true, status: true, queued: true, startedAt: true, endedAt: true, itemsExtracted: true, itemsWithoutPrice: true }).nullable(),
  lastSuccessAt: z.string().nullable().describe('Fin de la última lectura con productos'),
});
export const CollectionChannelsSchema = z.array(CollectionChannelSchema);
export const CollectionChannelDetailSchema = CollectionChannelSchema.extend({
  recipe: z
    .object({ version: Count, json: z.unknown(), approvedBy: z.string().nullable(), approvedAt: z.string().nullable() })
    .nullable()
    .describe('Solo con estrategias.ver'),
});
/** Sin él, solo los que están en uso. */
export const ChannelsQuerySchema = z.object({ archived: boolQuery.optional() });
export const UpdateChannelSchema = z
  .object({
    status: z.enum(['ACTIVO', 'PAUSADO']).optional(),
    dailyHour: z.number().int().min(0).max(23).nullable().optional(),
    /** Solo para recuperar un canal archivado; se archiva con DELETE. */
    archived: z.literal(false).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Indica al menos un campo');

// ---------- Crear un canal que se lee solo ----------
const line = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[\p{Cc}\p{Cf}]/u.test(v), 'quita los caracteres invisibles');
export const CreateWebChannelSchema = z
  .object({
    url: z.string().trim().min(1).max(500),
    name: line(120).optional(),
    type: z.enum(['COMPETIDOR', 'COMPRAVENTA']).default('COMPETIDOR'),
    competitorId: z.uuid().nullable().optional(),
    currency: z.string().trim().regex(/^[A-Z]{3}$/, 'código de 3 letras, p. ej. USD').nullable().optional(),
    dailyHour: z.number().int().min(0).max(23).nullable().default(6).describe('Hora de Cuba; null: no se lee sola'),
  })
  .strict();

// ---------- Escribir, probar y aprobar recetas ----------
export const ReadPageSchema = z.object({ url: z.string().trim().min(1).max(2000) }).strict();
export const ReadPageResultSchema = z.object({ note: z.string(), page: PageDigestSchema });
export const CreateStrategySchema = z
  .object({
    json: z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= 60_000, 'la receta es demasiado grande'),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export const ApproveStrategySchema = z.object({ dailyHour: z.number().int().min(0).max(23).optional() }).strict();

const TestSchema = z.object({
  id: z.string(),
  passed: z.boolean(),
  createdAt: z.string(),
  problems: z.array(z.string()).describe('Por qué no vale; vacío si es correcta'),
  found: Count,
  withTitle: Count,
  withPrice: Count.describe('Con precio y moneda'),
  withLink: Count.optional().describe('Con enlace propio'),
  incomplete: Count.optional().describe('Les falta precio, moneda o enlace: con más del 10 % la prueba no vale'),
  sampleIncomplete: Count.optional().describe('Lo mismo, solo en la muestra'),
  withErrors: Count,
  skipped: Count,
  pagesRead: Count,
  stopReason: z.string(),
  complete: z.boolean(),
  seconds: Count,
  errors: RunSchema.shape.errors,
  sample: z.array(
    z.object({
      title: z.string().nullable(), price: z.string().nullable(), currency: z.string().nullable(), sku: z.string().nullable(), brand: z.string().nullable(),
      available: z.boolean().nullable(), url: z.string().nullable(), category: z.string().nullable(), problems: z.array(z.object({ field: z.string(), code: z.string() })),
    }),
  ).describe('Hasta 20 productos'),
});
export const StrategySchema = z.object({
  id: z.string(),
  channel: z.object({ id: z.string(), name: z.string() }),
  version: Count,
  status: z.enum(['BORRADOR', 'PROPUESTA', 'APROBADA', 'RETIRADA']),
  isActive: z.boolean(),
  createdBy: z.enum(['PERSONA', 'AGENTE']),
  reason: z.string().nullable(),
  parentVersion: Count.nullable(),
  createdAt: z.string(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  canApprove: z.boolean().describe('La receta lo permite; además hace falta estrategias.aprobar'),
  canRestore: z.boolean(),
  testing: z.enum(['EN_COLA', 'EN_CURSO']).nullable(),
  testError: z.string().nullable().describe('Por qué no se pudo hacer la última prueba pedida'),
  lastTest: TestSchema.nullable(),
});
export const StrategiesSchema = z.array(StrategySchema);
export const StrategyDetailSchema = StrategySchema.extend({ json: z.unknown() });
