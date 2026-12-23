import { z } from 'zod';
import {
  COMPANY_TECHNOLOGIES_MAX,
  COMPANY_TECHNOLOGY_MAX_LENGTH,
  createCompanySchema,
  httpUrlSchema,
} from '../companies/companies.schemas.js';
import {
  PROSPECT_CLASSIFICATIONS,
  PROSPECT_SCORE_MAX,
} from './prospect-score.js';

export const companyTargetPathSchema = z.enum([
  'GOOGLE_MAPS',
  'WEB_PROSPECTING',
  'OSM',
  'OVERTURE',
  'ASSISTANT',
  'MANUAL',
]);
export const companyTargetCertaintySchema = z.enum([
  'COMPANY_WITH_SIGNALS',
  'RELEVANT_NOT_CONFIRMED',
  'INSUFFICIENT_INFO',
]);
export const companyRelationshipSchema = z.enum(['EMPLOYER', 'CLIENT', 'BOTH']);
export const companyTargetStatusSchema = z.enum([
  'NEW',
  'RESEARCHED',
  'CONTACTED',
  'DISCARDED',
]);
export const companyDiscoveredBySchema = z.enum([
  'OSM',
  'OVERTURE',
  'SCRAPER',
  'ASSISTANT',
  'MANUAL',
  'GOOGLE_MAPS',
]);

// ---------- Investigación de prospecto (S3) ----------

const criterion = (max: number) => z.number().int().min(0).max(max);
// Los máximos se imponen aquí (servidor); fitScore = suma (lo calcula el
// servicio, el del cliente se ignora).
export const scoreBreakdownSchema = z
  .object({
    services: criterion(PROSPECT_SCORE_MAX.services),
    need: criterion(PROSPECT_SCORE_MAX.need),
    economic: criterion(PROSPECT_SCORE_MAX.economic),
    contact: criterion(PROSPECT_SCORE_MAX.contact),
    external: criterion(PROSPECT_SCORE_MAX.external),
    location: criterion(PROSPECT_SCORE_MAX.location),
  })
  .strict();

// R1 · P3: motivo por criterio (parcial). Opcional: quien no lo envía sigue igual.
export const scoreRationaleEntrySchema = z
  .object({
    reason: z.string().trim().min(1).max(300),
    evidenceUrls: z.array(httpUrlSchema).max(10).default([]),
  })
  .strict();
export const scoreRationaleSchema = z
  .object({
    services: scoreRationaleEntrySchema.optional(),
    need: scoreRationaleEntrySchema.optional(),
    economic: scoreRationaleEntrySchema.optional(),
    contact: scoreRationaleEntrySchema.optional(),
    external: scoreRationaleEntrySchema.optional(),
    location: scoreRationaleEntrySchema.optional(),
  })
  .strict();
export type ScoreRationaleInput = z.infer<typeof scoreRationaleSchema>;

export const prospectConfidenceSchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);
export const prospectNeedKindSchema = z.enum(['DEMONSTRATED', 'INFERRED']);
// Zona: CDMX, ZM (zona metropolitana), REMOTE u otro texto libre.
export const metroAreaSchema = z.string().trim().min(1).max(100);
export const prospectClassificationSchema = z.enum(PROSPECT_CLASSIFICATIONS);

export const prospectEvidenceSchema = z.object({
  url: httpUrlSchema,
  excerpt: z.string().min(1).max(1000),
  type: z.enum(['FACT', 'INFERENCE']),
});

// RULE-007: solo canales públicos y siempre con la fuente donde se leyó.
export const prospectContactSchema = z.object({
  type: z.enum(['EMAIL', 'FORM', 'OTHER']),
  value: z.string().trim().min(1).max(500),
  personName: z.string().max(200).optional(),
  role: z.string().max(200).optional(),
  sourceUrl: httpUrlSchema,
});

const researchFields = {
  scoreBreakdown: scoreBreakdownSchema.optional(),
  scoreRationale: scoreRationaleSchema.optional(),
  need: z.string().max(2000).optional(),
  offer: z.string().max(2000).optional(),
  fitRationale: z.string().max(2000).optional(),
  confidence: prospectConfidenceSchema.optional(),
  needKind: prospectNeedKindSchema.optional(),
  // Se guardan en la Company del target.
  district: z.string().trim().min(1).max(200).optional(),
  metroArea: metroAreaSchema.optional(),
  evidence: z.array(prospectEvidenceSchema).max(50).optional(),
  contacts: z.array(prospectContactSchema).max(20).optional(),
};

export const companyResearchSchema = z
  .object(researchFields)
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'indica al menos un campo',
  });
export type CompanyResearchInput = z.infer<typeof companyResearchSchema>;

// Alta de un target: o bien con una Company existente (companyId, contrato
// original usado por discovery/assessments), o bien con los datos de la
// empresa (alta manual, DEC-042): se reconcilia por dominio o nombre
// normalizado antes de crear una nueva.
export const createCompanyTargetSchema = z
  .object({
    companyId: z.string().uuid().optional(),
    company: createCompanySchema.optional(),
    path: companyTargetPathSchema.optional(),
    priority: z.number().int().min(0).max(100).default(0),
    reason: z.string().max(2000).optional(),
    relationship: companyRelationshipSchema.optional(),
    status: companyTargetStatusSchema.optional(),
    discoveredBy: companyDiscoveredBySchema.optional(),
    searchDefinitionId: z.string().uuid().optional(),
    ...researchFields,
  })
  .refine((v) => Boolean(v.companyId) !== Boolean(v.company), {
    message: 'indica companyId o company (uno de los dos)',
  });
export type CreateCompanyTargetInput = z.infer<
  typeof createCompanyTargetSchema
>;

// PATCH: `reason: null` lo vacía (es el único campo opcional en BD; el resto
// tiene valor por defecto y no admite null). Body vacío -> 400; si nada
// cambia respecto a lo guardado, 200 sin evento de auditoría.
export const updateCompanyTargetSchema = z
  .object({
    certainty: companyTargetCertaintySchema.optional(),
    status: companyTargetStatusSchema.optional(),
    relationship: companyRelationshipSchema.optional(),
    priority: z.number().int().min(0).max(100).optional(),
    reason: z.string().max(2000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'indica al menos un campo',
  });
export type UpdateCompanyTargetInput = z.infer<
  typeof updateCompanyTargetSchema
>;

export const COMPANY_TARGETS_MAX_PAGE_SIZE = 100;

// Acepta "a,b" o parámetros repetidos (?technologies=a&technologies=b).
const csvList = z
  .union([z.string().max(4000), z.array(z.string().max(4000))])
  .transform((v) =>
    (Array.isArray(v) ? v : [v])
      .flatMap((s) => s.split(','))
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine(
    (list) =>
      list.length <= COMPANY_TECHNOLOGIES_MAX &&
      list.every((t) => t.length <= COMPANY_TECHNOLOGY_MAX_LENGTH),
    {
      message: `máximo ${COMPANY_TECHNOLOGIES_MAX} tecnologías de ${COMPANY_TECHNOLOGY_MAX_LENGTH} caracteres`,
    },
  );

export const listCompanyTargetsQuerySchema = z.object({
  relationship: companyRelationshipSchema.optional(),
  status: companyTargetStatusSchema.optional(),
  certainty: companyTargetCertaintySchema.optional(),
  path: companyTargetPathSchema.optional(),
  discoveredBy: companyDiscoveredBySchema.optional(),
  industry: z.string().min(1).max(200).optional(),
  country: z.string().min(1).max(200).optional(),
  city: z.string().min(1).max(200).optional(),
  technologies: csvList.optional(),
  q: z.string().trim().min(1).max(200).optional(),
  // Búsqueda amplia (S7b): nombre, descripción, dominio, web, sector, país,
  // ciudad, dirección, zona y tecnologías. `q` conserva su semántica estrecha.
  search: z.string().trim().min(1).max(200).optional(),
  classification: prospectClassificationSchema.optional(),
  metroArea: metroAreaSchema.optional(),
  sort: z.enum(['priority', 'score', 'createdAt', 'name']).default('priority'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(COMPANY_TARGETS_MAX_PAGE_SIZE)
    .default(25),
});
export type ListCompanyTargetsQuery = z.infer<
  typeof listCompanyTargetsQuerySchema
>;

// ---------- Mapa: GET /company-targets/map ----------

export const COMPANY_TARGETS_MAP_MAX_POINTS = 5000;

// Lista CSV (o parámetro repetido) de valores de un enum; vacía -> sin filtro.
function csvEnum<E extends z.ZodType<string>>(values: E) {
  return z
    .union([z.string().max(500), z.array(z.string().max(500))])
    .transform((v) =>
      (Array.isArray(v) ? v : [v])
        .flatMap((s) => s.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(values).max(20) as unknown as z.ZodType<z.output<E>[], string[]>,
    );
}

// "minLng,minLat,maxLng,maxLat" (orden GeoJSON/Leaflet).
const bboxSchema = z
  .string()
  .max(200)
  .transform((s) => s.split(',').map((n) => Number(n.trim())))
  .refine(
    (n) =>
      n.length === 4 &&
      n.every(Number.isFinite) &&
      n[0] >= -180 &&
      n[2] <= 180 &&
      n[1] >= -90 &&
      n[3] <= 90 &&
      n[0] <= n[2] &&
      n[1] <= n[3],
    { message: 'bbox: minLng,minLat,maxLng,maxLat válidos' },
  )
  .transform((n) => ({
    minLng: n[0],
    minLat: n[1],
    maxLng: n[2],
    maxLat: n[3],
  }));

const boolFlag = z.enum(['true', 'false']).transform((v) => v === 'true');

export const mapCompanyTargetsQuerySchema = z
  .object({
    relationship: csvEnum(companyRelationshipSchema).optional(),
    status: csvEnum(companyTargetStatusSchema).optional(),
    certainty: csvEnum(companyTargetCertaintySchema).optional(),
    path: csvEnum(companyTargetPathSchema).optional(),
    discoveredBy: csvEnum(companyDiscoveredBySchema).optional(),
    industry: z.string().min(1).max(200).optional(),
    country: z.string().min(1).max(200).optional(),
    city: z.string().min(1).max(200).optional(),
    technologies: csvList.optional(),
    q: z.string().trim().min(1).max(200).optional(),
    scoreMin: z.coerce.number().min(0).max(100).optional(),
    scoreMax: z.coerce.number().min(0).max(100).optional(),
    hasSignals: boolFlag.optional(),
    hasContacts: boolFlag.optional(),
    bbox: bboxSchema.optional(),
  })
  .refine(
    (v) =>
      v.scoreMin === undefined ||
      v.scoreMax === undefined ||
      v.scoreMin <= v.scoreMax,
    {
      message: 'scoreMin no puede ser mayor que scoreMax',
    },
  );
export type MapCompanyTargetsQuery = z.infer<
  typeof mapCompanyTargetsQuerySchema
>;

// S4 (D) · Correo a un prospecto: el agente escribe asunto y texto; el destinatario es un
// ContactChannel EMAIL de la empresa (guardado con su fuente). No aprueba ni envía.
export const prepareOutreachEmailSchema = z
  .object({
    contactChannelId: z.string().uuid(),
    subject: z.string().trim().min(1).max(300).refine((s) => !/[\r\n]/.test(s), 'subject must be a single line'),
    body: z.string().trim().min(1).max(20_000),
    citedEvidenceIds: z.array(z.string().uuid()).max(50).optional(),
    citedFactIds: z.array(z.string().uuid()).max(50).optional(),
  })
  .strict();
export type PrepareOutreachEmailInput = z.infer<typeof prepareOutreachEmailSchema>;
