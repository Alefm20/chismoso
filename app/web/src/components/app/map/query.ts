import type {
  CompanyDiscoveredBy,
  CompanyRelationship,
  CompanyTargetCertainty,
  CompanyTargetPath,
  CompanyTargetStatus,
} from "@/lib/api/company-types"
import {
  certaintyLabel,
  discoveredByLabel,
  pathLabel,
  relationshipLabel,
  statusLabel,
} from "../companies/query"

export type ColorBy = "status" | "score" | "relationship" | "certainty"
export const COLOR_BY_LABEL: Record<ColorBy, string> = {
  status: "Estado",
  score: "Encaje",
  relationship: "Relación",
  certainty: "Certeza",
}

// Filtros que viajan al servidor (GET /company-targets/map). El resto del
// estado de la pantalla (selección, color) es de UI y no provoca recarga.
export interface MapSearch {
  status: CompanyTargetStatus[]
  relationship: CompanyRelationship[]
  certainty: CompanyTargetCertainty[]
  path: CompanyTargetPath[]
  discoveredBy: CompanyDiscoveredBy[]
  technologies: string[]
  industry?: string
  country?: string
  city?: string
  q?: string
  scoreMin?: number
  hasSignals?: boolean
  hasContacts?: boolean
}

export interface MapUiState {
  colorBy: ColorBy
  selected?: string
}

type RawParams = Record<string, string | string[] | undefined>

const ENUM_KEYS = ["status", "relationship", "certainty", "path", "discoveredBy"] as const
type EnumKey = (typeof ENUM_KEYS)[number]

export const ENUM_LABELS: Record<EnumKey, Record<string, string>> = {
  status: statusLabel,
  relationship: relationshipLabel,
  certainty: certaintyLabel,
  path: pathLabel,
  discoveredBy: discoveredByLabel,
}

export const FILTER_TITLES: Record<EnumKey | "industry" | "country" | "city" | "technologies", string> = {
  status: "Estado",
  relationship: "Relación",
  certainty: "Certeza",
  path: "Vía",
  discoveredBy: "Origen",
  industry: "Sector",
  country: "País",
  city: "Ciudad",
  technologies: "Tecnología",
}

function list(value: string | string[] | undefined): string[] {
  return (Array.isArray(value) ? value : [value ?? ""])
    .flatMap((s) => s.split(","))
    .map((s) => s.trim())
    .filter(Boolean)
}

function first(value: string | string[] | undefined) {
  return list(Array.isArray(value) ? value[0] : value)[0]
}

function text(value: string | string[] | undefined) {
  const v = (Array.isArray(value) ? value[0] : value)?.trim()
  return v ? v.slice(0, 200) : undefined
}

// searchParams -> criterios válidos; lo que no encaje se descarta en vez de
// provocar un 400 en la API.
export function parseMapSearchParams(raw: RawParams): MapSearch {
  const enums = Object.fromEntries(
    ENUM_KEYS.map((key) => [key, list(raw[key]).filter((v) => v in ENUM_LABELS[key])]),
  ) as Pick<MapSearch, EnumKey>
  const scoreMin = Number(first(raw.scoreMin))
  const search: MapSearch = {
    ...enums,
    technologies: list(raw.technologies).slice(0, 20),
    industry: text(raw.industry),
    country: text(raw.country),
    city: text(raw.city),
    q: text(raw.q),
    scoreMin: Number.isFinite(scoreMin) && first(raw.scoreMin) !== undefined && scoreMin > 0 ? Math.min(scoreMin, 100) : undefined,
    hasSignals: first(raw.hasSignals) === "true" ? true : undefined,
    hasContacts: first(raw.hasContacts) === "true" ? true : undefined,
  }
  return search
}

export function parseMapUi(raw: RawParams): MapUiState {
  const colorBy = first(raw.colorBy)
  return {
    colorBy: colorBy && colorBy in COLOR_BY_LABEL ? (colorBy as ColorBy) : "status",
    selected: text(raw.selected),
  }
}

// Criterios -> parámetros de URL (y de la API: mismos nombres, CSV).
export function searchToParams(search: MapSearch): URLSearchParams {
  const sp = new URLSearchParams()
  for (const key of ENUM_KEYS) if (search[key].length) sp.set(key, search[key].join(","))
  if (search.technologies.length) sp.set("technologies", search.technologies.join(","))
  for (const key of ["industry", "country", "city", "q"] as const) {
    if (search[key]) sp.set(key, search[key])
  }
  if (search.scoreMin) sp.set("scoreMin", String(search.scoreMin))
  if (search.hasSignals) sp.set("hasSignals", "true")
  if (search.hasContacts) sp.set("hasContacts", "true")
  return sp
}

export function toMapApiQuery(search: MapSearch) {
  return Object.fromEntries(searchToParams(search))
}

export interface FilterChip {
  id: string
  label: string
  remove: (search: MapSearch) => MapSearch
}

// Un chip por cada valor activo, para mostrarlos y quitarlos uno a uno.
export function filterChips(search: MapSearch): FilterChip[] {
  const chips: FilterChip[] = []
  for (const key of ENUM_KEYS) {
    for (const value of search[key]) {
      chips.push({
        id: `${key}:${value}`,
        label: `${FILTER_TITLES[key]}: ${ENUM_LABELS[key][value]}`,
        remove: (s) => ({ ...s, [key]: s[key].filter((v: string) => v !== value) }),
      })
    }
  }
  for (const value of search.technologies) {
    chips.push({
      id: `technologies:${value}`,
      label: `Tecnología: ${value}`,
      remove: (s) => ({ ...s, technologies: s.technologies.filter((v) => v !== value) }),
    })
  }
  for (const key of ["industry", "country", "city", "q"] as const) {
    const value = search[key]
    if (value) {
      chips.push({
        id: key,
        label: key === "q" ? `Texto: ${value}` : `${FILTER_TITLES[key]}: ${value}`,
        remove: (s) => ({ ...s, [key]: undefined }),
      })
    }
  }
  if (search.scoreMin) {
    chips.push({ id: "scoreMin", label: `Encaje ≥ ${search.scoreMin}`, remove: (s) => ({ ...s, scoreMin: undefined }) })
  }
  if (search.hasSignals) {
    chips.push({ id: "hasSignals", label: "Con señales", remove: (s) => ({ ...s, hasSignals: undefined }) })
  }
  if (search.hasContacts) {
    chips.push({ id: "hasContacts", label: "Con contacto", remove: (s) => ({ ...s, hasContacts: undefined }) })
  }
  return chips
}

export const EMPTY_MAP_SEARCH: MapSearch = {
  status: [],
  relationship: [],
  certainty: [],
  path: [],
  discoveredBy: [],
  technologies: [],
}

// Enlace a /companies (tabla) o /map conservando los filtros compartidos.
export function mapHrefFromCompanies(raw: RawParams): string {
  const sp = new URLSearchParams()
  for (const key of ["industry", "country", "city", "q"] as const) {
    const v = text(raw[key])
    if (v) sp.set(key, v)
  }
  for (const key of ["status", "relationship", "certainty", "path", "discoveredBy", "technologies"] as const) {
    const v = list(raw[key])
    if (v.length) sp.set(key, v.join(","))
  }
  const qs = sp.toString()
  return qs ? `/map?${qs}` : "/map"
}

export function tableHrefFromMap(search: MapSearch): string {
  // La tabla filtra por un único valor por campo: se pasa el primero.
  const sp = new URLSearchParams()
  for (const key of ENUM_KEYS) if (search[key][0]) sp.set(key, search[key][0])
  if (search.technologies.length) sp.set("technologies", search.technologies.join(","))
  for (const key of ["industry", "country", "city", "q"] as const) if (search[key]) sp.set(key, search[key])
  const qs = sp.toString()
  return qs ? `/companies?${qs}` : "/companies"
}
