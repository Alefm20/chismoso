// Cuentas y textos del estudio de mercado. Todo son precios ofertados (RULE-022). Los importes
// son texto decimal: solo se pasan a número para colocar marcas, nunca para enseñarlos.
import type { PricePoint } from "@/components/ds/market/price-history-chart"
import type { Share, StudyOverview, StudyPosition, Trends } from "@/lib/api/study-types"
import { compareDecimal, formatPrice, LOCALE } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"
import { plural } from "@/components/app/market/market-utils"

export type StudyFilter = { market?: string; category?: string }
export type Period = 7 | 30
type Trend = Trends["items"][number]
type Change = Trend["change7"]

export const usd = (amount: string) => formatPrice({ amount, currency: "USD" })
export const productName = (p: { brand: string; model: string }) => `${p.brand} ${p.model}`
export const offersText = (n: number) => plural(n, "oferta", "ofertas")
export const sellersText = (n: number) => plural(n, "vendedor", "vendedores")

const percentFormat = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 })
/** Sin signo: el sentido lo dice la palabra que lo acompaña. */
export const percentText = (pct: number) => `${percentFormat.format(Math.abs(pct))} %`

/** «vistas el 23 dic 2026» o «vistas entre el … y el …»; null sin ofertas. */
export function seenText({ from, to }: { from: string | null; to: string | null }): string | null {
  if (!from || !to) return null
  return from === to ? `vistas el ${formatDay(from)}` : `vistas entre el ${formatDay(from)} y el ${formatDay(to)}`
}

/** Con qué tasas se pasaron a USD las ofertas que estaban en otra moneda; null si no hizo falta. */
export function ratesText(rates: StudyOverview["rates"]): string | null {
  if (!rates) return null
  const when = rates.from === rates.to ? `del ${formatDay(rates.from)}` : `del ${formatDay(rates.from)} al ${formatDay(rates.to)}`
  return `${offersText(rates.offers)} en otra moneda, en USD con la tasa ${rates.series.join(", ")} ${when}.`
}

export const tooFewText = (offers: number, minOffers: number) => `Datos insuficientes: ${offersText(offers)} y hacen falta ${minOffers}`

// ---------- Tendencias ----------
const DAY_MS = 86_400_000
export const changeOf = (item: Trend, period: Period) => (period === 7 ? item.change7 : item.change30)

export const DIRECTION_LABEL = { SUBE: "Sube", BAJA: "Baja", ESTABLE: "Estable" } as const

export function changeText(change: Change): string {
  if (change.status !== "OK" || change.pct === null || !change.direction || !change.day) return "Datos insuficientes"
  const since = `desde el ${formatDay(change.day)}`
  return change.direction === "ESTABLE" ? `Estable ${since}` : `${DIRECTION_LABEL[change.direction]} un ${percentText(change.pct)} ${since}`
}

/** Los días del periodo y, de ellos, los que tienen cifra: los demás no se dibujan. */
export function trendPoints(series: Trend["series"], today: string, period: Period): { days: Trend["series"]; points: PricePoint[] } {
  const first = Date.parse(today) - period * DAY_MS
  const days = series.filter((s) => Date.parse(s.day) >= first)
  return { days, points: days.flatMap((s) => (s.status === "OK" && s.median !== null ? [{ date: s.day, price: s.median }] : [])) }
}

// ---------- Reparto ----------
/** Las ofertas de las competencias que no caben en la lista pedida. */
export function shareRest({ offers, total, items, unidentified }: Share): { competitors: number; offers: number; pct: number } {
  const rest = offers - unidentified.offers - items.reduce((sum, i) => sum + i.offers, 0)
  return { competitors: total - items.length, offers: rest, pct: offers ? Math.round((rest * 10_000) / offers) / 100 : 0 }
}

// ---------- Posición ----------
/** Dónde cae cada precio, en tanto por ciento, entre el menor y el mayor de todos. null sin cifras del mercado. */
export function positionScale({ market, own }: Pick<StudyPosition, "market" | "own">) {
  const { status, min, median, max } = market
  if (status !== "OK" || min === null || median === null || max === null) return null
  const priced = own.flatMap((o) => (o.priceUsd === null ? [] : [{ id: o.storeProductId, price: o.priceUsd }]))
  const all = [min, max, ...priced.map((p) => p.price)]
  const [low, high] = [all.reduce((a, b) => (compareDecimal(b, a) < 0 ? b : a)), all.reduce((a, b) => (compareDecimal(b, a) > 0 ? b : a))]
  const place = (value: string) => (low === high ? 50 : ((Number(value) - Number(low)) / (Number(high) - Number(low))) * 100)
  return { low, high, min: place(min), median: place(median), max: place(max), own: priced.map((p) => ({ id: p.id, at: place(p.price) })) }
}
