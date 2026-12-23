// Esquemas zod de /fx (validan la petición y describen OpenAPI).
// Tasas e importes siempre como string decimal, nunca float.
import { z } from 'zod';
import { AMOUNT_RE, isDay } from './exchange-rate.service.js';

export const USAGES = ['IMPORTACION', 'VENTAS', 'MERCADO'] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha YYYY-MM-DD').refine(isDay, 'Fecha no válida');
const currency = z.string().regex(/^[A-Za-z]{3}$/, 'Código ISO de 3 letras').transform((s) => s.toUpperCase());
const decimal = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Decimal con hasta 14 enteros y 4 decimales');
const positiveRate = decimal.refine((s) => /[1-9]/.test(s), 'La tasa debe ser mayor que 0');
const seriesKey = z.string().min(1).max(50);

export const SeriesListSchema = z.array(z.object({ key: z.string(), name: z.string() }));

export const RatesQuerySchema = z.object({
  series: seriesKey.optional(),
  from: currency.optional(),
  to: currency.optional(),
  desde: day.optional(),
  hasta: day.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});

export const RateSchema = z.object({ id: z.string(), seriesKey: z.string(), from: z.string(), to: z.string(), rate: z.string(), date: z.string() });
export const RatesPageSchema = z.object({ items: z.array(RateSchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });

export const RateAtQuerySchema = z.object({ series: seriesKey, from: currency, to: currency, date: day });
export const RateAtSchema = z.object({ rate: z.string(), date: z.string() });

export const ConvertQuerySchema = z.object({
  amount: z.string().regex(AMOUNT_RE, 'Importe decimal'),
  from: currency,
  to: currency,
  date: day,
  usage: z.enum(USAGES).optional(),
  series: seriesKey.optional(),
});
export const ConvertResultSchema = z.object({ amount: z.string(), rate: z.string(), rateDate: z.string(), seriesKey: z.string().nullable(), inverse: z.boolean() });

export const CreateRateSchema = z.object({ seriesKey, from: currency, to: currency, date: day, rate: positiveRate }).refine((v) => v.from !== v.to, {
  message: 'Las monedas deben ser distintas',
  path: ['to'],
});
export const UpdateRateSchema = z.object({ rate: positiveRate });

export const ImportRatesSchema = z.object({
  seriesKey,
  format: z.enum(['csv', 'xlsx']).default('csv'),
  /** CSV en texto (columnas fecha,desde,hasta,tasa) o .xlsx en base64. */
  content: z.string().min(1).max(2_000_000),
  dryRun: z.boolean().default(true),
});
export const ImportRowSchema = z.object({
  line: z.number().int(),
  date: z.string().nullable(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  rate: z.string().nullable(),
  status: z.enum(['NUEVA', 'EXISTE', 'ERROR']),
  /** Con status EXISTE, la tasa que ya guarda la serie: no cambia aunque `rate` sea otra. */
  storedRate: z.string().nullable(),
  /** Código estable del motivo; solo con status ERROR. */
  errorCode: z.string().nullable(),
  error: z.string().nullable(),
});
export const ImportResultSchema = z.object({
  dryRun: z.boolean(),
  rows: z.array(ImportRowSchema),
  created: z.number().int(),
  skipped: z.number().int(),
  errors: z.number().int(),
});

export const UsageParamSchema = z.enum(USAGES);
export const SetUsageSchema = z.object({ seriesKey });
export const UsageItemSchema = z.object({
  usage: z.enum(USAGES),
  seriesKey: z.string().nullable(),
  seriesName: z.string().nullable(),
  /** Tasa USD→CUP vigente hoy en esa serie. */
  current: RateAtSchema.nullable(),
});
export const TodaySchema = z.object({ date: z.string(), timezone: z.string() });
export const UsageListSchema = z.array(UsageItemSchema);

export type ImportRow = z.infer<typeof ImportRowSchema>;
