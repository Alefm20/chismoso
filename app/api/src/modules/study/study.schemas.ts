// Contratos (Zod -> OpenAPI) de /study. Importes: texto decimal en USD. Porcentajes:
// número con dos decimales. Toda cifra lleva su día y cuántas ofertas la forman.
import { z } from 'zod';
import { NO_CONTROL } from '../catalog/attribute-schema.js';
import { isDay } from '../fx/exchange-rate.service.js';
import { isWebUrl } from '../market/market.schemas.js';
import { maskPhones } from '../market/phone-mask.js';

const Usd = z.string().describe('USD, Decimal(18,4) como texto').nullable();
const UnitUsd = z.string().describe('USD por unidad de medida, 6 decimales, como texto').nullable();
const Day = z.string().describe('YYYY-MM-DD, día de Cuba');
const Pct = z.number().describe('Porcentaje con dos decimales');
const Count = z.number().int();
const StatusEnum = z.enum(['OK', 'DATOS_INSUFICIENTES']).describe('DATOS_INSUFICIENTES: menos de 3 ofertas; las cifras van a null');
const Basis = z.literal('OFERTADO').describe('Precios anunciados: no son ventas');

const Filters = {
  market: z.string().trim().min(1).max(50).regex(...NO_CONTROL).optional().describe('Clave del mercado, p. ej. energia'),
  category: z.uuid().optional().describe('Id de la categoría; incluye las que cuelgan de ella'),
};
const Limit = z.coerce.number().int().min(1).max(100).default(20);

export const OverviewQuerySchema = z.object(Filters);
export const MostOfferedQuerySchema = z.object({
  ...Filters,
  q: z.string().trim().min(1).max(100).regex(...NO_CONTROL).optional().describe('Palabras de la marca o el modelo; `rank` sigue siendo el puesto entre todos'),
  limit: Limit,
});
export const TrendsQuerySchema = z.object({ ...Filters, productId: z.uuid().optional().describe('Id del producto maestro'), limit: Limit });
export const ShareQuerySchema = z.object({ ...Filters, limit: Limit });

const MarketRef = z.object({ key: z.string(), name: z.string() });
const CategoryRef = z.object({ id: z.string(), name: z.string(), path: z.string() });
const ProductRef = z.object({ id: z.string(), brand: z.string(), model: z.string(), market: MarketRef, category: CategoryRef });
const Asked = { basis: Basis, day: Day, minOffers: Count.describe('Ofertas que hacen falta para dar una cifra'), market: MarketRef.nullable(), category: CategoryRef.nullable() };
const Excluded = z.object({ dubious: Count, unavailable: Count, withoutPrice: Count, withoutUsd: Count, requests: Count.describe('Alguien pide comprar: no es una oferta') }).describe('Lo que no entra en ninguna cifra');
const Seen = { from: Day.nullable().describe('La oferta contada que hace más que no se ve'), to: Day.nullable() };

const Rates = z.object({ offers: Count, series: z.array(z.string()), from: Day, to: Day }).nullable().describe('Tasas con que se pasaron a USD las ofertas contadas que estaban en otra moneda; null = ninguna');

const ProductFigures = {
  offers: Count,
  sellers: Count,
  status: StatusEnum,
  min: Usd,
  median: Usd,
  max: Usd,
  unit: z.string().describe('Medida, p. ej. USD/W'),
  minUnit: UnitUsd,
  medianUnit: UnitUsd,
  maxUnit: UnitUsd,
  rates: Rates,
  ...Seen,
};

export const OverviewSchema = z.object({
  ...Asked,
  offers: Count,
  sellers: Count,
  competitors: Count,
  products: Count,
  withoutProduct: Count.describe('Ofertas contadas sin producto confirmado'),
  withoutCategory: Count.describe('De ellas, las que tampoco tienen categoría: no salen en ningún mercado'),
  ...Seen,
  rates: Rates,
  excluded: Excluded,
  sources: z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), offers: Count, lastSeenOn: Day })),
  markets: z.array(z.object({ ...MarketRef.shape, offers: Count, sellers: Count, products: Count, pct: Pct })),
  categories: z.array(
    z.object({
      ...CategoryRef.shape, market: MarketRef, offers: Count, sellers: Count, products: Count,
      status: StatusEnum, measuredOffers: Count.describe('Ofertas con medida: las que forman la cifra'),
      unit: z.string(), minUnit: UnitUsd, medianUnit: UnitUsd, maxUnit: UnitUsd,
      comparable: z.boolean().describe('false: se vende por unidad y mezclaría productos distintos'),
    }),
  ),
  historyFrom: Day.nullable().describe('Primer día guardado'),
  historyTo: Day.nullable(),
});

export const MostOfferedSchema = z.object({
  ...Asked,
  offers: Count.describe('Todas las contadas en lo pedido, con o sin producto'),
  excluded: Excluded,
  withoutProduct: Count,
  total: Count.describe('Productos distintos'),
  items: z.array(z.object({ rank: Count, product: ProductRef, pct: Pct.describe('Parte de las ofertas contadas'), ...ProductFigures })),
});

const Change = z
  .object({ status: StatusEnum, day: Day.nullable().describe('Día con el que se compara; null si no hay'), offers: Count, median: Usd, pct: Pct.nullable(), direction: z.enum(['SUBE', 'BAJA', 'ESTABLE']).nullable() })
  .describe('Cambio de la mediana respecto a ese día');
export const TrendsSchema = z.object({
  ...Asked,
  stablePct: z.number().describe('Un cambio menor que este, en %, es ESTABLE'),
  excluded: Excluded,
  total: Count,
  items: z.array(
    z.object({
      product: ProductRef,
      ...ProductFigures,
      change7: Change,
      change30: Change,
      series: z.array(z.object({ day: Day, offers: Count, status: StatusEnum, median: Usd, medianUnit: UnitUsd })).describe('Últimos 30 días guardados y hoy'),
    }),
  ),
});

export const ShareSchema = z.object({
  ...Asked,
  offers: Count,
  sellers: Count,
  excluded: Excluded,
  total: Count.describe('Competencias con ofertas'),
  items: z.array(z.object({ competitorId: z.string(), name: z.string(), offers: Count, products: Count, pct: Pct })),
  unidentified: z.object({ offers: Count, sellers: Count, pct: Pct }).describe('Vendedores sin competencia asignada'),
});

export const PositionSchema = z.object({
  basis: Basis,
  day: Day,
  minOffers: Count,
  inLinePct: z.number().describe('Hasta esta distancia de la mediana, en %, es EN_LINEA'),
  product: ProductRef,
  market: z.object({ ...ProductFigures, excluded: Excluded }),
  ownHidden: z.boolean().describe('true: falta el permiso tienda.ver'),
  own: z.array(
    z.object({
      storeProductId: z.string(),
      name: z.string(),
      sku: z.string().nullable(),
      day: Day.describe('Día de la foto de la tienda'),
      available: z.boolean().nullable(),
      priceUsd: Usd.describe('Lo que se paga; null si la tienda da un rango o no hay tasa'),
      priceUnit: UnitUsd,
      diffPct: Pct.nullable().describe('Respecto a la mediana'),
      position: z.enum(['POR_DEBAJO', 'EN_LINEA', 'POR_ENCIMA']).nullable(),
      cheaperOffers: Count.nullable().describe('Ofertas contadas por debajo de este precio'),
    }),
  ),
});

// ---------- Informes ----------
export const FigureSchema = z.object({ label: z.string().trim().min(1).max(200), value: z.string().trim().min(1).max(60), unit: z.string().trim().max(30).nullable().default(null), day: Day, offers: Count.min(0).nullable().default(null) });
export const SourceSchema = z.object({ title: z.string().trim().min(1).max(200), url: z.string().nullable().default(null), date: Day });
export const ReportsQuerySchema = z.object({ market: Filters.market, page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) });
const PlainText = (max: number) => z.string().trim().min(1).max(max).regex(/^[\P{Cc}\n\t]*$/u, 'Sin caracteres de control').overwrite((v) => maskPhones(v));
/** Lo que se guarda al confirmar un informe. */
export const CreateReportSchema = z
  .object({
    title: PlainText(200),
    body: PlainText(20_000),
    market: z.string().trim().min(1).max(50).nullable(),
    periodFrom: Day.refine(isDay, 'fecha no válida: AAAA-MM-DD'),
    periodTo: Day.refine(isDay, 'fecha no válida: AAAA-MM-DD'),
    figures: z.array(z.object({ label: PlainText(200), value: PlainText(60), unit: PlainText(30).nullable().default(null), day: Day.refine(isDay, 'fecha no válida: AAAA-MM-DD'), offers: Count.min(0).nullable().default(null) }).strict()).max(50),
    sources: z.array(z.object({ title: PlainText(200), url: z.string().trim().max(500).refine(isWebUrl, 'dirección no válida: http o https').nullable().default(null), date: Day.refine(isDay, 'fecha no válida: AAAA-MM-DD') }).strict()).max(30),
  })
  .strict()
  .refine((r) => r.periodFrom <= r.periodTo, { path: ['periodTo'], message: 'el periodo acaba antes de empezar' });
const ReportSummarySchema = z.object({
  id: z.string(), title: z.string(), market: MarketRef.nullable().describe('null: todos los mercados'), periodFrom: Day, periodTo: Day,
  createdBy: z.string(), author: z.string().nullable(), createdAt: z.string(),
});
export const ReportsPageSchema = z.object({ items: z.array(ReportSummarySchema), total: Count, page: Count, pageSize: Count });
export const ReportSchema = ReportSummarySchema.extend({ body: z.string().describe('Texto; no es HTML'), figures: z.array(FigureSchema), sources: z.array(SourceSchema) });
