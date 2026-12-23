// Contratos (Zod -> OpenAPI) de los canales que se leen solos y de sus ejecuciones.
import { z } from 'zod';
import { ChannelSchema } from '../market/market.schemas.js';

const Health = z.enum(['OK', 'DEGRADADO', 'ROTO']);
const RunStatus = z.enum(['EN_CURSO', 'COMPLETADA', 'FALLIDA', 'CANCELADA']);
const Count = z.number().int();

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
export const UpdateChannelSchema = z
  .object({
    status: z.enum(['ACTIVO', 'PAUSADO']).optional(),
    dailyHour: z.number().int().min(0).max(23).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Indica al menos un campo');
