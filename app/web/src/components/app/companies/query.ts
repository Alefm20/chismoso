import type {
  CompanyDiscoveredBy,
  CompanyRelationship,
  CompanyTargetCertainty,
  CompanyTargetPath,
  CompanyTargetSort,
  CompanyTargetStatus,
  ProspectClassification,
} from "@/lib/api/company-types"

export const COMPANIES_PAGE_SIZE = 25
export const COMPANIES_MAX_PAGE_SIZE = 100

export const relationshipLabel: Record<CompanyRelationship, string> = {
  EMPLOYER: "Empleador",
  CLIENT: "Cliente",
  BOTH: "Ambos",
}

export const statusLabel: Record<CompanyTargetStatus, string> = {
  NEW: "Nueva",
  RESEARCHED: "Investigada",
  CONTACTED: "Contactada",
  DISCARDED: "Descartada",
}

export const certaintyLabel: Record<CompanyTargetCertainty, string> = {
  COMPANY_WITH_SIGNALS: "Empresa con señales",
  RELEVANT_NOT_CONFIRMED: "Relevante sin confirmar",
  INSUFFICIENT_INFO: "Información insuficiente",
}

export const pathLabel: Record<CompanyTargetPath, string> = {
  GOOGLE_MAPS: "Google Maps",
  WEB_PROSPECTING: "Prospección web",
  OSM: "Mapa (OSM)",
  OVERTURE: "Mapa (Overture)",
  ASSISTANT: "Asistente",
  MANUAL: "Manual",
}

export const discoveredByLabel: Record<CompanyDiscoveredBy, string> = {
  OSM: "Mapa (OSM)",
  OVERTURE: "Mapa (Overture)",
  SCRAPER: "Scraper",
  ASSISTANT: "Asistente",
  MANUAL: "Manual",
  GOOGLE_MAPS: "Google Maps",
}

export const classificationLabel: Record<ProspectClassification, string> = {
  Prioritario: "Prioritario (85+)",
  Interesante: "Interesante (70-84)",
  Potencial: "Potencial (50-69)",
  Baja: "Baja (<50)",
}

export const sortLabel: Record<CompanyTargetSort, string> = {
  priority: "Prioridad",
  score: "Encaje",
  createdAt: "Más recientes",
  name: "Nombre",
}

export interface CompanySearch {
  relationship?: CompanyRelationship
  status?: CompanyTargetStatus
  certainty?: CompanyTargetCertainty
  path?: CompanyTargetPath
  discoveredBy?: CompanyDiscoveredBy
  industry?: string
  country?: string
  city?: string
  technologies?: string[]
  q?: string
  classification?: ProspectClassification
  metroArea?: string
  sort?: CompanyTargetSort
  page: number
  pageSize?: number
}

type RawParams = Record<string, string | string[] | undefined>

function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value
  const trimmed = v?.trim()
  return trimmed ? trimmed : undefined
}

function oneOf<T extends string>(labels: Record<T, string>, value: string | undefined) {
  return value && value in labels ? (value as T) : undefined
}

function positiveInt(value: string | undefined) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : undefined
}

// searchParams de la URL -> criterios válidos; lo que no encaje se descarta
// en vez de provocar un 400 en la API.
export function parseCompanySearchParams(raw: RawParams): CompanySearch {
  const technologies = (Array.isArray(raw.technologies) ? raw.technologies : [raw.technologies ?? ""])
    .flatMap((s) => s.split(","))
    .map((s) => s.trim())
    .filter(Boolean)
  const pageSize = positiveInt(first(raw.pageSize))

  const search: CompanySearch = {
    relationship: oneOf(relationshipLabel, first(raw.relationship)),
    status: oneOf(statusLabel, first(raw.status)),
    certainty: oneOf(certaintyLabel, first(raw.certainty)),
    path: oneOf(pathLabel, first(raw.path)),
    discoveredBy: oneOf(discoveredByLabel, first(raw.discoveredBy)),
    industry: first(raw.industry),
    country: first(raw.country),
    city: first(raw.city),
    technologies: technologies.length ? technologies : undefined,
    q: first(raw.q),
    classification: oneOf(classificationLabel, first(raw.classification)),
    metroArea: first(raw.metroArea),
    sort: oneOf(sortLabel, first(raw.sort)),
    page: positiveInt(first(raw.page)) ?? 1,
    pageSize: pageSize ? Math.min(pageSize, COMPANIES_MAX_PAGE_SIZE) : undefined,
  }
  return Object.fromEntries(
    Object.entries(search).filter(([, v]) => v !== undefined),
  ) as CompanySearch
}

export function toApiQuery(search: CompanySearch) {
  const { technologies, pageSize, ...rest } = search
  return {
    ...rest,
    ...(technologies?.length ? { technologies: technologies.join(",") } : {}),
    pageSize: pageSize ?? COMPANIES_PAGE_SIZE,
  }
}

export function hasActiveFilters(search: CompanySearch) {
  return Object.keys(search).some((key) => !["page", "pageSize", "sort"].includes(key))
}
