// Contratos (Zod -> OpenAPI) de competencias, contactos, canales, ofertas con
// historial y comparación por producto. Los importes son siempre texto decimal.
// Contactos: solo salen por sus dos rutas de lectura (contactos.ver); en el resto
// solo se dice si los hay.
import { z } from 'zod';
import { NO_CONTROL } from '../catalog/attribute-schema.js';
import { isDay } from '../fx/exchange-rate.service.js';
import { ConfidenceRulesSchema, MatchingRulesSchema } from './confidence-rules.js';
import { maskPhones } from './phone-mask.js';

const Decimal = z.string().describe('Decimal(18,4) como texto');
const UnitDecimal = z.string().describe('USD por unidad de medida, 6 decimales, como texto');
const Rate = z.string().describe('Decimal(28,10) como texto: USD por 1 unidad de la moneda');
const AmountInput = z.string().trim().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Importe con hasta 4 decimales, como texto (p. ej. "12.5")').describe('Decimal como texto, mayor que cero');
const Day = z.string().refine(isDay, 'La fecha no es válida: se espera un día real como YYYY-MM-DD').describe('Día YYYY-MM-DD, en hora de Cuba');
const Currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Moneda de 3 letras, como USD o CUP');
const Confidence = z.enum(['CONFIRMADO', 'RUMOR', 'DUDOSO']);
const Kind = z.enum(['OFERTA', 'SOLICITUD']).describe('SOLICITUD: alguien pide comprar; no cuenta como precio ofrecido');
const Health = z.enum(['OK', 'DEGRADADO', 'ROTO']).nullable().describe('null: todavía no se ha leído');
const Page = { total: z.number().int(), page: z.number().int(), pageSize: z.number().int() };
const PageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};
/** Texto obligatorio de una línea, tal cual: solo para lo que se guarda cifrado o se sustituye después. */
const RawText = (max: number) => z.string().trim().min(1).max(max).regex(...NO_CONTROL);
/** Texto que se guarda en claro: sin los teléfonos que lleve escritos. */
const Text = (max: number) => RawText(max).overwrite((v) => maskPhones(v));
/** Texto que admite saltos de línea. */
const Note = z.string().trim().min(1).max(1000).regex(/^[\P{Cc}\n\r\t]*$/u, 'Sin caracteres de control').overwrite((v) => maskPhones(v));
const Filter = (max: number) => z.string().trim().max(max).regex(...NO_CONTROL).optional();
const TextList = z.array(Text(80)).max(30);
const boolQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

/** Enlace que se puede guardar y enseñar: http o https, sin usuario ni espacios, y que no sea un contacto (wa.me…). */
export function isWebUrl(value: string): boolean {
  if (!/^https?:\/\/[^\s\p{Cc}]+$/iu.test(value)) return false;
  try {
    const url = new URL(value);
    return url.username === '' && url.password === '' && maskPhones(value) === value;
  } catch {
    return false;
  }
}
const WebUrl = (max: number) => z.string().trim().max(max).refine(isWebUrl, 'Dirección no válida: debe empezar por http:// o https:// y no ser un contacto (WhatsApp, teléfono)').describe('Dirección http o https');
const Phone = z.string().trim().min(6).max(40).regex(/^[+\d\s().-]+$/, 'Teléfono no válido');
const someField = [(v: object) => Object.keys(v).length > 0, 'Indica al menos un campo'] as const;

export const OkSchema = z.object({ ok: z.literal(true) });

// ---------- Competencias ----------
const SourceSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  baseUrl: z.string().nullable(),
  status: z.string(),
  health: Health,
  /** Fin de la última lectura completada. */
  lastReadAt: z.string().nullable(),
});
export const CompetitorSchema = z.object({
  id: z.string(),
  name: z.string(),
  website: z.string().nullable(),
  province: z.string().nullable(),
  channels: z.array(z.string()).describe('Dónde vende, en texto libre. Las webs que se leen están en `sources`'),
  categories: z.array(z.string()),
  brands: z.array(z.string()),
  payment: z.string().nullable(),
  delivery: z.string().nullable(),
  warranty: z.string().nullable(),
  health: Health,
  sources: z.array(SourceSchema),
  lastReadAt: z.string().nullable(),
  offerCount: z.number().int(),
  contactCount: z.number().int(),
  archivedAt: z.string().nullable(),
});
export const CompetitorsPageSchema = z.object({ items: z.array(CompetitorSchema), ...Page });
export const CompetitorsQuerySchema = z.object({
  q: Filter(100),
  province: Filter(80),
  channel: Filter(80),
  category: Filter(80),
  brand: Filter(80),
  archived: boolQuery.optional(),
  ...PageQuery,
});
const CompetitorFields = {
  website: WebUrl(500).nullable().optional(),
  province: Text(80).nullable().optional(),
  channels: TextList.optional(),
  categories: TextList.optional(),
  brands: TextList.optional(),
  payment: Text(300).nullable().optional(),
  delivery: Text(300).nullable().optional(),
  warranty: Text(300).nullable().optional(),
};
export const CreateCompetitorSchema = z.object({ name: Text(200), ...CompetitorFields }).strict();
export const UpdateCompetitorSchema = z
  .object({
    name: Text(200).optional(),
    ...CompetitorFields,
    /** Solo para recuperar una competencia archivada; se archiva con DELETE. */
    archived: z.literal(false).optional(),
  })
  .strict()
  .refine(...someField);
const CompetitorChangeSchema = z.object({ at: z.string(), action: z.string(), actorId: z.string().nullable(), before: z.unknown(), after: z.unknown() });
export const CompetitorDetailSchema = CompetitorSchema.extend({ history: z.array(CompetitorChangeSchema) });

// ---------- Contactos ----------
export const ContactsSchema = z.array(z.object({ id: z.string(), name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), createdAt: z.string() }));
/** Lo que devuelve una escritura: quien edita no tiene por qué poder leer. */
export const ContactSavedSchema = z.object({ id: z.string(), hasName: z.boolean(), hasPhone: z.boolean(), hasEmail: z.boolean(), createdAt: z.string() });
const ContactFields = {
  name: RawText(200).nullable().optional(),
  phone: Phone.nullable().optional(),
  email: z.email('Correo no válido').max(200).nullable().optional(),
};
export const CreateContactSchema = z
  .object(ContactFields)
  .strict()
  .refine((v) => Boolean(v.name || v.phone || v.email), 'Indica nombre, teléfono o correo');
export const UpdateContactSchema = z.object(ContactFields).strict().refine(...someField);
export const SellerSchema = z.object({ offerId: z.string(), sellerName: z.string().nullable(), phone: z.string().nullable() });

// ---------- Canales ----------
export const ChannelSchema = SourceSchema.omit({ lastReadAt: true }).extend({ competitorId: z.string().nullable(), offerCount: z.number().int(), archivedAt: z.string().nullable() });
export const CreateChannelSchema = z
  .object({ name: Text(120), baseUrl: WebUrl(500).optional(), type: z.enum(['MANUAL', 'IMPORTACION']).default('MANUAL'), competitorId: z.uuid().nullable().optional() })
  .strict();

// ---------- Ofertas ----------
const PricePointSchema = z.object({
  date: z.string(),
  amount: Decimal,
  currency: z.string(),
  amountUsd: Decimal.nullable(),
  rate: Rate.nullable(),
  rateDate: z.string().nullable(),
  rateSeries: z.string().nullable(),
  usdMissing: z.boolean(),
});
const MatchRef = z.object({ id: z.string(), masterProductId: z.string(), brand: z.string(), model: z.string(), status: z.string(), method: z.string(), confidence: Decimal });
export const OfferSchema = z.object({
  id: z.string(),
  title: z.string(),
  externalId: z.string(),
  kind: Kind,
  itemType: z.enum(['PRODUCTO', 'SERVICIO']),
  categoryId: z.string().nullable(),
  brand: z.string().nullable(),
  sku: z.string().nullable(),
  channel: z.object({ id: z.string(), name: z.string(), type: z.string() }),
  competitor: z.object({ id: z.string(), name: z.string() }).nullable(),
  hasSellerName: z.boolean(),
  hasSellerPhone: z.boolean(),
  province: z.string().nullable(),
  price: Decimal.nullable(),
  currency: z.string().nullable(),
  priceUsd: Decimal.nullable(),
  usdMissing: z.boolean().describe('Hay precio, pero no había serie o tasa para pasarlo a USD'),
  confidence: Confidence,
  note: z.string().nullable(),
  condition: z.string().nullable(),
  url: z.string().nullable(),
  available: z.boolean(),
  firstSeenAt: z.string(),
  lastSeenAt: z.string(),
  archivedAt: z.string().nullable(),
  match: MatchRef.nullable(),
});
export const OffersPageSchema = z.object({ items: z.array(OfferSchema), ...Page });
export const OfferDetailSchema = OfferSchema.extend({ history: z.array(PricePointSchema), matches: z.array(MatchRef) });
export const OfferUpdatedSchema = OfferDetailSchema.extend({
  /** Qué pasó con el precio enviado; null si no se envió ninguno. */
  priceUpdate: z
    .object({
      late: z.boolean().describe('Su fecha es anterior a la última vez que se vio la oferta: entra en el historial y el precio vigente no cambia'),
      currentChanged: z.boolean().describe('Cambió el precio vigente'),
    })
    .nullable(),
});
export const OffersQuerySchema = z.object({
  q: Filter(100),
  channel: z.uuid().optional(),
  competitor: z.uuid().optional(),
  /** Mercado (clave) o categoría, de la oferta o de su producto confirmado. */
  market: Filter(40),
  category: z.uuid().optional(),
  confidence: Confidence.optional(),
  kind: Kind.optional(),
  available: boolQuery.optional(),
  /** Días, en hora de Cuba, en que se vio por última vez. */
  from: Day.optional(),
  to: Day.optional(),
  /** Solo las que cambiaron de precio en estos últimos días, como en el Resumen. */
  changedDays: z.coerce.number().int().min(1).max(90).optional(),
  /** Solo las archivadas; sin él, solo las que están en uso. */
  archived: boolQuery.optional(),
  ...PageQuery,
});
export const CreateOfferSchema = z
  .object({
    channelId: z.uuid(),
    competitorId: z.uuid().nullable().optional(),
    categoryId: z.uuid().nullable().optional(),
    title: Text(300),
    /** Si lleva un teléfono se guarda un código estable en su lugar. */
    externalId: RawText(400).optional(),
    kind: Kind.default('OFERTA'),
    itemType: z.enum(['PRODUCTO', 'SERVICIO']).default('PRODUCTO'),
    brand: Text(80).nullable().optional(),
    sku: RawText(120).overwrite((v) => maskPhones(v, 'reference')).nullable().optional(),
    sellerName: RawText(200).nullable().optional(),
    sellerPhone: Phone.nullable().optional(),
    province: Text(120).nullable().optional(),
    price: AmountInput.nullable().optional(),
    currency: Currency.optional(),
    date: Day.optional(),
    note: Note.nullable().optional(),
    condition: Text(200).nullable().optional(),
    url: WebUrl(1000).nullable().optional(),
    /** Si no viene, la calculan las reglas de confianza de la empresa. */
    confidence: Confidence.optional(),
  })
  .strict()
  .refine((v) => !v.price || v.currency, { message: 'Indica la moneda del precio', path: ['currency'] });
export const UpdateOfferSchema = z
  .object({
    price: AmountInput.optional(),
    currency: Currency.optional(),
    date: Day.optional(),
    confidence: Confidence.optional(),
    note: Note.nullable().optional(),
    available: z.boolean().optional(),
    /** Solo para recuperar una oferta archivada; se archiva con DELETE. */
    archived: z.literal(false).optional(),
  })
  .strict()
  .refine(...someField)
  .refine((v) => v.price !== undefined || (v.currency === undefined && v.date === undefined), { message: 'La moneda y la fecha van con un precio', path: ['price'] });

// ---------- Comparación de un producto ----------
export const ProductMarketSchema = z.object({
  /** Son precios ofrecidos, no ventas. */
  basis: z.literal('OFERTADO'),
  product: z.object({ id: z.string(), brand: z.string(), model: z.string(), market: z.string(), comparableQty: Decimal.nullable().describe('Cuántas unidades de `comparableUnit` trae; null: no se sabe y no hay precio por medida'), comparableUnit: z.string().describe('La medida con la que se compara: una batería va por USD/kWh y un panel por USD/W') }),
  current: z.object({
    offers: z.number().int().describe('Ofertas que cuentan: disponibles, con precio en USD y no dudosas'),
    sellers: z.number().int().describe('Vendedores con precio: cada uno cuenta una vez'),
    /** Ofertas confirmadas de este producto que no entran en las cifras. Cada una cuenta una vez, por el primer motivo que cumpla en este orden. */
    excluded: z.object({
      requests: z.number().int().describe('Solicitudes de compra: no son ofertas y no salen en la lista'),
      unavailable: z.number().int().describe('Agotadas o retiradas'),
      withoutPrice: z.number().int(),
      withoutUsd: z.number().int().describe('Con precio, pero sin serie o tasa para pasarlo a USD'),
      dubious: z.number().int().describe('Con confianza DUDOSO'),
    }),
    from: z.string().nullable().describe('Día de la observación más antigua que cuenta'),
    to: z.string().nullable(),
    last: Decimal.nullable(),
    min: Decimal.nullable(),
    median: Decimal.nullable(),
    max: Decimal.nullable(),
    minUnit: UnitDecimal.nullable(),
    medianUnit: UnitDecimal.nullable(),
    maxUnit: UnitDecimal.nullable(),
  }),
  sellers: z.array(
    z.object({
      key: z.string(),
      competitorId: z.string().nullable(),
      name: z.string().nullable().describe('null: vendedor sin competencia asignada'),
      last: Decimal.nullable(),
      lastUnit: UnitDecimal.nullable(),
      lastDate: z.string().nullable(),
      offers: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          channel: z.string(),
          condition: z.string().nullable(),
          confidence: Confidence,
          available: z.boolean(),
          priceUsd: Decimal.nullable(),
          unitUsd: UnitDecimal.nullable(),
          lastSeenAt: z.string(),
          lastSeenOn: z.string().describe('Día en Cuba en que se vio por última vez'),
          excluded: z.enum(['AGOTADA', 'SIN_PRECIO', 'SIN_USD', 'DUDOSA']).nullable().describe('Por qué no entra en las cifras; null: sí entra'),
          series: z.array(z.object({ date: z.string(), amountUsd: Decimal, unitUsd: UnitDecimal.nullable() })),
        }),
      ),
    }),
  ),
  /** Hay más de 500 ofertas confirmadas: solo se tienen en cuenta, también en `excluded`, las vistas más recientemente. */
  truncated: z.boolean(),
});

// ---------- Reglas de la empresa ----------
export const MarketRulesSchema = z.object({ confidence: ConfidenceRulesSchema, matching: MatchingRulesSchema });
export const UpdateMarketRulesSchema = z
  // La sección que no viene se conserva; dentro de una sección, lo que falta toma su valor por defecto.
  .object({ confidence: ConfidenceRulesSchema.optional(), matching: MatchingRulesSchema.optional() })
  .strict()
  .refine(...someField);

// ---------- Emparejar ----------
const SuggestionSchema = z.object({
  id: z.string().describe('El de la sugerencia: es el que se confirma o rechaza'),
  masterProductId: z.string(),
  brand: z.string(),
  model: z.string(),
  market: z.string(),
  categoryPath: z.string(),
  comparableQty: Decimal.nullable(),
  comparableUnit: z.string(),
  confidence: Decimal.describe('De 0 a 1'),
  method: z.string(),
  reasons: z.array(z.string()).describe('Por qué se sugiere'),
  warnings: z.array(z.string()).describe('Qué comprobar antes de confirmar'),
  blocked: z.array(z.string()).describe('Por qué ya no se puede confirmar: los datos cambiaron y no son equivalentes. Normalmente vacío'),
});
export const MatchQueueSchema = z.object({ items: z.array(z.object({ offer: OfferSchema, suggestions: z.array(SuggestionSchema) })), ...Page });
export const MatchQueueQuerySchema = z.object({
  q: Filter(100),
  /** Una sola oferta. */
  offer: z.uuid().optional(),
  channel: z.uuid().optional(),
  competitor: z.uuid().optional(),
  /** Mercado (clave) de la oferta o de alguno de los productos sugeridos. */
  market: Filter(40),
  /** true: ofertas con sugerencias. false: las que no tienen ninguna y hay que emparejar a mano. */
  suggested: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  ...PageQuery,
});
export const MatchSchema = MatchRef.extend({ offerId: z.string() });
export const ManualMatchSchema = z
  .object({
    masterProductId: z.uuid(),
    /** Si la oferta ya tiene otro producto, hay que decir que se cambia. */
    replace: z.boolean().default(false),
  })
  .strict();
export const SuggestResultSchema = z.object({
  offers: z.number().int().describe('Ofertas sin producto revisadas'),
  created: z.number().int().describe('Sugerencias nuevas'),
  removed: z.number().int().describe('Sugerencias que ya no valen y se han quitado'),
});

// ---------- Importar los Excel de precios ----------
export const MarketImportFieldsSchema = z.object({
  /** Moneda de los precios que no la dicen, para todo el archivo. */
  currency: z.preprocess((v) => (v === '' ? undefined : v), Currency.optional()),
}).default({ currency: undefined }); // sin ningún campo no llega cuerpo
const ImportCounts = {
  offersToCreate: z.number().int(),
  offersToUpdate: z.number().int().describe('Ofertas que ya estaban y reciben algún precio o su competencia'),
  pricesToAdd: z.number().int().describe('Precios que entran en el historial'),
  usdMissing: z.number().int().describe('De ellos, los que entran sin USD porque no hay serie o tasa de esa fecha'),
};
export const MarketImportPreviewSchema = z.object({
  previewId: z.string(),
  fileName: z.string(),
  format: z.enum(['PRECIOS', 'REVOLICO']),
  sheets: z.array(z.string()),
  ignoredSheets: z.array(z.string()).describe('Hojas que no se han leído'),
  needsCurrency: z.boolean().describe('Hay precios sin moneda: vuelve a enviar el archivo con el campo `currency`'),
  fileRate: Decimal.nullable().describe('Tasa CUP por USD anotada en el archivo. Solo informa: se usa la de la empresa'),
  expiresAt: z.string(),
  total: z.number().int(),
  valid: z.number().int(),
  invalid: z.number().int(),
  ...ImportCounts,
  unregisteredSellers: z.number().int().describe('Vendedores del archivo que no son una competencia registrada; al confirmar se pueden crear'),
  rows: z.array(
    z.object({
      sheet: z.string(),
      row: z.number().int(),
      status: z.enum(['NUEVA', 'ACTUALIZA', 'SIN_CAMBIOS', 'ERROR']).describe('NUEVA: crea la oferta. ACTUALIZA: añade algo a una oferta. SIN_CAMBIOS: ya estaba. ERROR: no se carga'),
      title: z.string(),
      date: z.string().nullable(),
      price: Decimal.nullable(),
      currency: z.string().nullable(),
      pricesToAdd: z.number().int(),
      /** El nombre del vendedor no sale: solo si es una competencia ya registrada. */
      seller: z.enum(['COMPETENCIA', 'SIN_REGISTRAR', 'PARTICULAR']).nullable(),
      competitor: z.object({ id: z.string(), name: z.string() }).nullable(),
      errors: z.array(z.string()),
      warnings: z.array(z.string()),
    }),
  ),
});
export const MarketImportCommitSchema = z
  .object({
    previewId: z.uuid(),
    /** Los vendedores sin registrar son tiendas: crearlos como competencias, con su nombre. Los particulares nunca se crean. */
    createCompetitors: z.boolean().default(false),
  })
  .strict();
export const MarketImportResultSchema = z.object({
  complete: z.boolean().describe('false: solo se cargó una parte; `message` dice cuánto y qué hacer'),
  message: z.string().nullable(),
  offersCreated: z.number().int(),
  offersUpdated: z.number().int(),
  pricesAdded: z.number().int(),
  usdMissing: z.number().int(),
  competitorsCreated: z.number().int(),
  suggestions: z.number().int().describe('Sugerencias de emparejamiento nuevas'),
  skipped: z.number().int().describe('Filas con error, que no se cargan'),
  offersPending: z.number().int().describe('Ofertas del archivo que faltan por cargar'),
});
