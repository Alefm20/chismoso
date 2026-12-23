import type { CompanyMapPoint } from "@/lib/api/company-types"
import type { ColorBy } from "./query"

export interface ColorBucket {
  key: string
  label: string
  color: string
}

const STATUS: ColorBucket[] = [
  { key: "NEW", label: "Nueva", color: "#2563eb" },
  { key: "RESEARCHED", label: "Investigada", color: "#7c3aed" },
  { key: "CONTACTED", label: "Contactada", color: "#16a34a" },
  { key: "DISCARDED", label: "Descartada", color: "#6b7280" },
]
const RELATIONSHIP: ColorBucket[] = [
  { key: "EMPLOYER", label: "Empleador", color: "#2563eb" },
  { key: "CLIENT", label: "Cliente", color: "#ea580c" },
  { key: "BOTH", label: "Ambos", color: "#7c3aed" },
]
const CERTAINTY: ColorBucket[] = [
  { key: "COMPANY_WITH_SIGNALS", label: "Con señales", color: "#16a34a" },
  { key: "RELEVANT_NOT_CONFIRMED", label: "Relevante sin confirmar", color: "#d97706" },
  { key: "INSUFFICIENT_INFO", label: "Info. insuficiente", color: "#6b7280" },
]
const SCORE: ColorBucket[] = [
  { key: "high", label: "Alto (≥ 75)", color: "#15803d" },
  { key: "mid", label: "Medio (50–74)", color: "#2563eb" },
  { key: "low", label: "Bajo (25–49)", color: "#d97706" },
  { key: "veryLow", label: "Muy bajo (< 25)", color: "#dc2626" },
  { key: "none", label: "Sin evaluar", color: "#6b7280" },
]

const BUCKETS: Record<ColorBy, ColorBucket[]> = {
  status: STATUS,
  relationship: RELATIONSHIP,
  certainty: CERTAINTY,
  score: SCORE,
}

export function scoreBucket(score: number | null): string {
  if (score === null) return "none"
  if (score >= 75) return "high"
  if (score >= 50) return "mid"
  if (score >= 25) return "low"
  return "veryLow"
}

export function bucketKey(point: CompanyMapPoint, colorBy: ColorBy): string {
  return colorBy === "score" ? scoreBucket(point.score) : point[colorBy]
}

export function legendFor(colorBy: ColorBy): ColorBucket[] {
  return BUCKETS[colorBy]
}

export function pointColor(point: CompanyMapPoint, colorBy: ColorBy): string {
  const key = bucketKey(point, colorBy)
  return BUCKETS[colorBy].find((b) => b.key === key)?.color ?? "#6b7280"
}

// Conteo por categoría de la dimensión de color activa (para la leyenda).
export function countBuckets(points: CompanyMapPoint[], colorBy: ColorBy) {
  const counts = new Map<string, number>()
  for (const p of points) {
    const key = bucketKey(p, colorBy)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

export interface MapBounds {
  minLat: number
  minLng: number
  maxLat: number
  maxLng: number
}

export function inBounds(p: { lat: number; lng: number }, b: MapBounds | null) {
  return !b || (p.lat >= b.minLat && p.lat <= b.maxLat && p.lng >= b.minLng && p.lng <= b.maxLng)
}

// Más encaje primero; sin encaje al final; desempate por prioridad y nombre.
export function compareByRelevance(a: CompanyMapPoint, b: CompanyMapPoint) {
  return (b.score ?? -1) - (a.score ?? -1) || b.priority - a.priority || a.name.localeCompare(b.name)
}
