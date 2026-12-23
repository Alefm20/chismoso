// Lo que comparten las pantallas de competencias y ofertas. Todo son precios ofrecidos, nunca
// ventas (RULE-022). Los importes son texto decimal.
import type { Confidence } from "@/components/ds/market/confidence-badge"
import type { PricePoint } from "@/components/ds/market/price-history-chart"
import type { Channel, Offer, OfferDetail, OfferUpdated, ProductMarketData } from "@/lib/api/market-types"
import { todayKey, zonedDayKey } from "@/lib/date"
import { compareDecimal, formatAmount, formatPrice } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"

/** Las fechas de los precios son días de Cuba, se mire desde donde se mire. */
export const CUBA = "America/Havana"
export const cubaDay = (iso: string) => zonedDayKey(iso, CUBA)
export const cubaToday = () => todayKey(CUBA)

export const CONFIDENCE_LEVEL: Record<Offer["confidence"], Confidence> = { CONFIRMADO: "confirmed", RUMOR: "rumor", DUDOSO: "doubtful" }
export const CONFIDENCE_OPTIONS = [
  { value: "CONFIRMADO", label: "Confirmado" },
  { value: "RUMOR", label: "Rumor" },
  { value: "DUDOSO", label: "Dudoso" },
]
export const HEALTH_LABEL: Record<NonNullable<Channel["health"]>, string> = { OK: "Se lee bien", DEGRADADO: "Se lee con fallos", ROTO: "No se puede leer" }
export const MATCH_STATUS: Record<string, string> = { PENDIENTE: "Por confirmar", CONFIRMADO: "Confirmada", RECHAZADO: "Descartada" }

/** Va en cada formulario con texto libre: se dice antes de guardar, no después. */
export const PHONE_NOTICE = "Si escribes un teléfono en estos campos, se guardará como «[teléfono]»."

export const priceText = (amount: string | null | undefined, currency: string | null | undefined) => (amount && currency ? formatPrice({ amount, currency }) : "Sin precio")

/** «0.2364 USD/W»: lo que cuesta cada unidad de la medida con la que se compara. */
export function unitText(value: string | null, unit: string): string | null {
  return value === null ? null : `${compareDecimal(value, "0.01") < 0 ? formatAmount(value, 4, 6) : formatAmount(value, 4)} ${unit}`
}

// ---------- La tasa con la que se pasó un precio a USD ----------
/** El decimal como entero, sin pasar por number: «1.5» con 4 decimales es 15000. */
const scaled = (value: string, decimals: number) => {
  const [int, frac = ""] = value.split(".")
  return BigInt(int + frac.padEnd(decimals, "0").slice(0, decimals))
}
/** a / b como texto, redondeado. */
function divide(a: bigint, b: bigint, decimals: number): string {
  const two = BigInt(2)
  const digits = ((a * BigInt(10) ** BigInt(decimals) * two + b) / (two * b)).toString().padStart(decimals + 1, "0")
  return decimals ? `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}` : digits
}
export type ReadableRate = { from: string; to: string; rate: string }

/** La tasa del historial (USD por 1 unidad) en el sentido en que se dice: «1 USD = 420 CUP». */
export function appliedRate(currency: string, usdPerUnit: string): ReadableRate {
  if (compareDecimal(usdPerUnit, "1") >= 0) return { from: currency, to: "USD", rate: usdPerUnit }
  // Con 10 decimales, la inversa de una tasa de más de 1000 no da para 4 exactos.
  return { from: "USD", to: currency, rate: divide(BigInt(10) ** BigInt(10), scaled(usdPerUnit, 10), compareDecimal(usdPerUnit, "0.001") > 0 ? 4 : 2) }
}

/**
 * En las listas la API no da la tasa: sale de dividir el precio entre su equivalente. `approx` si
 * los decimales guardados no bastan para los céntimos; null si no bastan ni para la unidad.
 */
export function effectiveRate(price: string, currency: string, priceUsd: string): (ReadableRate & { approx: boolean }) | null {
  const [p, u] = [scaled(price, 4), scaled(priceUsd, 4)]
  if (p === BigInt(0) || u === BigInt(0)) return null
  const [big, small, from, to] = p > u ? [p, u, "USD", currency] : [u, p, currency, "USD"]
  // El equivalente está redondeado a medio diezmilésimo (medio en `u`): eso mueve la tasa
  // tasa / (2 × u), con tasa = big / small.
  const errorBelow = (oneIn: number) => big * BigInt(oneIn) < small * u * BigInt(2)
  if (errorBelow(200)) return { from, to, rate: divide(big, small, 2), approx: false }
  if (errorBelow(2)) return { from, to, rate: divide(big, small, 0), approx: true }
  return null
}

/** «1 oferta», «2 ofertas». */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export const splitList = (raw: string) => [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))]

/** El estado es texto libre. Ante la duda, usado: comparar uno usado como si fuera nuevo engaña más. */
export function conditionKind(condition: string | null): "new" | "used" | null {
  if (!condition) return null
  if (/usad|segunda mano|semi\s?nuev|como nuev|reacondicionad|refurb|de uso/i.test(condition)) return "used"
  return /nuev|sellad/i.test(condition) ? "new" : null
}

/** Por qué una oferta no entra en el mínimo, la mediana y el máximo. */
export const EXCLUDED_LABEL = { AGOTADA: "Agotada o retirada", SIN_PRECIO: "Sin precio", SIN_USD: "Sin tasa", DUDOSA: "Dudosa" } as const

export function excludedReasons(excluded: ProductMarketData["current"]["excluded"]) {
  const { dubious, unavailable, withoutPrice, withoutUsd, requests } = excluded
  const reasons = [
    dubious && plural(dubious, "dudosa", "dudosas"),
    unavailable && plural(unavailable, "agotada o retirada", "agotadas o retiradas"),
    withoutPrice && `${withoutPrice} sin precio`,
    withoutUsd && plural(withoutUsd, "sin tasa para pasarla a USD", "sin tasa para pasarlas a USD"),
    requests && plural(requests, "solicitud de compra", "solicitudes de compra"),
  ].filter((r) => typeof r === "string")
  return { total: dubious + unavailable + withoutPrice + withoutUsd + requests, reasons }
}

/** Los puntos de la gráfica, todos en la misma moneda: la del precio o, si cambió, USD (`omitted`: los que no lo tienen). */
export function historyChart(history: OfferDetail["history"]): { points: PricePoint[]; currency: string; omitted: number } {
  const currencies = new Set(history.map((h) => h.currency))
  if (currencies.size <= 1) return { currency: history[0]?.currency ?? "USD", omitted: 0, points: history.map((h) => ({ date: h.date, price: h.amount })) }
  const points = history.flatMap((h) => (h.amountUsd === null ? [] : [{ date: h.date, price: h.amountUsd }]))
  return { currency: "USD", omitted: history.length - points.length, points }
}

/** Qué pasó con el precio que se acaba de poner con fecha `day`; null si no se puso ninguno. */
export function priceUpdateText(saved: OfferUpdated, day: string): string | null {
  if (!saved.priceUpdate) return null
  const current = priceText(saved.price, saved.currency)
  if (saved.priceUpdate.currentChanged) return `El precio vigente ha cambiado: ahora es ${current}.`
  if (saved.priceUpdate.late)
    return `El precio vigente no ha cambiado: sigue siendo ${current}, visto el ${formatDay(cubaDay(saved.lastSeenAt))}. El que has puesto es de una fecha anterior (${formatDay(day)}) y queda en el historial.`
  return `El precio vigente no ha cambiado: ya era ${current}.`
}
