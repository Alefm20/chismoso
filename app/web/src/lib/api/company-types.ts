// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

export interface Company {
  id: string
  name: string
  domain: string | null
  mapsPlaceId: string | null
  normalizedNameLocation: string | null
  osmId: string | null
  website: string | null
  type: CompanyType | null
  industry: string | null
  size: string | null
  country: string | null
  city: string | null
  address: string | null
  lat: number | null
  lng: number | null
  technologies: string[]
  linkedinUrl: string | null
  /** Alcaldía o municipio. */
  district: string | null
  /** Zona: CDMX, ZM (zona metropolitana), REMOTE u otra. */
  metroArea: string | null
  description: string | null
  phone: string | null
  createdAt: string
  updatedAt: string
}

export type CompanyType =
  | "STARTUP"
  | "AGENCY"
  | "SMB"
  | "ENTERPRISE"
  | "PUBLIC"
  | "NONPROFIT"
  | "OTHER"

export type CompanyTargetPath = "GOOGLE_MAPS" | "WEB_PROSPECTING" | "OSM" | "OVERTURE" | "ASSISTANT" | "MANUAL"

export type CompanyRelationship = "EMPLOYER" | "CLIENT" | "BOTH"

export type CompanyTargetStatus = "NEW" | "RESEARCHED" | "CONTACTED" | "DISCARDED"

export type CompanyDiscoveredBy = "OSM" | "OVERTURE" | "SCRAPER" | "ASSISTANT" | "MANUAL" | "GOOGLE_MAPS"

export type CompanyTargetSort = "priority" | "score" | "createdAt" | "name"

export type CompanyTargetCertainty =
  | "COMPANY_WITH_SIGNALS"
  | "RELEVANT_NOT_CONFIRMED"
  | "INSUFFICIENT_INFO"

export interface CompanyTarget {
  id: string
  companyId: string
  company: Company
  path: CompanyTargetPath
  certainty: CompanyTargetCertainty
  priority: number
  reason: string | null
  relationship: CompanyRelationship
  status: CompanyTargetStatus
  discoveredBy: CompanyDiscoveredBy
  searchDefinitionId: string | null
  fitScore: number | null
  // Investigación de prospecto: fitScore es la suma del desglose.
  scoreBreakdown: ProspectScoreBreakdown | null
  // Por qué de cada criterio (R2b); null si la investigación es anterior.
  scoreRationale: ProspectScoreRationale | null
  need: string | null
  offer: string | null
  fitRationale: string | null
  confidence: ProspectConfidence | null
  needKind: ProspectNeedKind | null
  researchedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ProspectScoreBreakdown {
  services: number
  need: number
  economic: number
  contact: number
  external: number
  location: number
}

export interface ProspectCriterionRationale {
  reason: string
  evidenceUrls: string[]
  /** Ajuste calculado por FindWork (no por el modelo). */
  serverReason?: string
  modelValue?: number
}

export type ProspectScoreRationale = Partial<Record<keyof ProspectScoreBreakdown, ProspectCriterionRationale>>

export type ProspectConfidence = "LOW" | "MEDIUM" | "HIGH"
export type ProspectNeedKind = "DEMONSTRATED" | "INFERRED"
/** Derivada en la API: 85+ / 70-84 / 50-69 / <50. */
export type ProspectClassification = "Prioritario" | "Interesante" | "Potencial" | "Baja"

export interface Evidence {
  id: string
  entityType: string
  entityId: string
  url: string
  excerpt: string
  type: "FACT" | "INFERENCE"
  retrievedAt: string
  createdAt: string
}

// Fila de GET /company-targets: incluye contactos y señales de la empresa
// y `score` (último assessment o fitScore) para no hacer N+1 desde el front.
export interface CompanyTargetListItem extends CompanyTarget {
  company: Company & { contacts: ContactChannel[]; hiringSignals: CompanyHiringSignal[] }
  score: number | null
  classification: ProspectClassification | null
}

// GET /company-targets/:id: además, la evidencia del target.
export interface CompanyTargetDetail extends CompanyTargetListItem {
  evidence: Evidence[]
}

export interface CompanyTargetPage {
  items: CompanyTargetListItem[]
  total: number
  page: number
  pageSize: number
}

export type ContactChannelType = "EMAIL" | "FORM" | "OTHER"

export interface ContactChannel {
  id: string
  companyId: string
  type: ContactChannelType
  value: string
  personName: string | null
  role: string | null
  sourceUrl: string | null
  createdAt: string
}

export type HiringSignalType =
  | "VACANCY_WEB"
  | "PUBLIC_ANNOUNCEMENT"
  | "GROWTH"
  | "NEW_PRODUCT"
  | "DESCRIBED_TECH_NEED"
  | "OTHER"

export type HiringSignalConfidence = "LOW" | "MEDIUM" | "HIGH"

export interface CompanyHiringSignal {
  id: string
  companyId: string
  type: HiringSignalType
  url: string
  date: string
  excerpt: string
  confidence: HiringSignalConfidence
  createdAt: string
}

// Búsqueda de empresas en OSM (DEC-042, S2): catálogo y estado del run.
export interface CompanySearchCategory {
  key: string
  label: string
}

export type CompanySearchRunStatus = "RUNNING" | "COMPLETED" | "FAILED"

export interface CompanySearchRun {
  id: string
  searchDefinitionId: string
  startedAt: string
  finishedAt: string | null
  newCount: number
  updatedCount: number
  duplicateCount: number
  errorCount: number
  errors: { message?: string } | null
  status: CompanySearchRunStatus
  searchDefinition: { id: string; name: string; terms: string[]; zones: string[] }
}

// Investigación de la web pública de la empresa (DEC-042, S3; RULE-008).
export type CompanyEnrichmentStatus =
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "PAUSED"
  | "CANCELLED"

export interface CompanyEnrichmentResult {
  website: string
  pagesVisited: string[]
  blockedByRobots: string[]
  errors: string[]
  fieldsUpdated: string[]
  contactsAdded: { type: ContactChannelType; value: string; sourceUrl: string }[]
  hiringSignalsAdded: { url: string }[]
  technologiesFound: string[]
  targetsResearched: string[]
}

export type CompanyEnrichmentMode = "SCRAPER" | "AGENT"

// Resultado del modo AGENT (S2/S3 de la investigación con IA): amplía el del
// scraper con el resumen, los cambios aplicados con su fuente y los avisos.
export interface AgentEnrichmentResult extends CompanyEnrichmentResult {
  mode: "AGENT"
  summary: string
  /** URLs devueltas por el buscador (no leídas). */
  searchResults?: string[]
  changes: {
    field: string
    before: string | string[] | null
    after: string | string[]
    sourceUrl: string | null
  }[]
  discarded: { kind: string; key: string; url: string; reason: string }[]
  blocked: { url: string; reason: string }[]
}

export interface CompanyEnrichment {
  id: string
  companyId: string
  taskId: string
  status: CompanyEnrichmentStatus
  mode: CompanyEnrichmentMode
  tokensUsed: number | null
  result: CompanyEnrichmentResult | AgentEnrichmentResult | null
  error: string | null
  createdAt: string
  finishedAt: string | null
}

// Punto de GET /company-targets/map: versión ligera de un target (sin
// contactos ni señales completos, solo sus conteos). El detalle completo se
// pide al seleccionar (GET /company-targets/{id}).
export interface CompanyMapPoint {
  id: string
  companyId: string
  name: string
  lat: number
  lng: number
  status: CompanyTargetStatus
  relationship: CompanyRelationship
  certainty: CompanyTargetCertainty
  path: CompanyTargetPath
  discoveredBy: CompanyDiscoveredBy
  priority: number
  score: number | null
  industry: string | null
  city: string | null
  country: string | null
  technologies: string[]
  contactsCount: number
  signalsCount: number
  hasEmail: boolean
}

export interface FacetCount {
  value: string
  count: number
}

export interface CompanyMapFacets {
  status: FacetCount[]
  relationship: FacetCount[]
  certainty: FacetCount[]
  path: FacetCount[]
  discoveredBy: FacetCount[]
  industry: FacetCount[]
  country: FacetCount[]
  city: FacetCount[]
  technologies: FacetCount[]
}

export interface CompanyMapResult {
  items: CompanyMapPoint[]
  /** Empresas que cumplen los filtros (con o sin ubicación). */
  total: number
  withoutLocation: number
  inView: number
  truncated: boolean
  facets: CompanyMapFacets
}
