// Reglas de las tasas en pantalla. La tasa es siempre texto decimal y dice cuántos CUP
// vale 1 unidad de la otra moneda; el sentido contrario lo calcula la API.
import { formatDate } from "@/lib/date"
import { formatAmount } from "@/lib/format/money"
import { decimalProblemText, parseDecimal } from "@/lib/format/decimal"

export const RATE_USAGES = ["IMPORTACION", "VENTAS", "MERCADO"] as const
export type RateUsage = (typeof RATE_USAGES)[number]
export const USAGE_LABEL: Record<RateUsage, string> = { IMPORTACION: "Importación", VENTAS: "Ventas", MERCADO: "Mercado" }
export const USAGE_HINT: Record<RateUsage, string> = {
  IMPORTACION: "Para lo que cuesta traer la mercancía.",
  VENTAS: "Para nuestros precios de venta.",
  MERCADO: "Para comparar los precios de la competencia.",
}

/** Monedas que se ofrecen al cargar una tasa. El CUP no está: siempre es el destino. */
export const RATE_CURRENCIES = ["USD", "EUR", "MLC"] as const

/** A partir de cuántos días sin tasa nueva se avisa; el mismo que STALE_RATE_DAYS en la API. */
export const STALE_DAYS = 3

const RATE_DECIMALS = 4

export function parseRate(input: string): { rate: string; error: null } | { rate: null; error: string } {
  const { value, problem } = parseDecimal(input, { maxFraction: RATE_DECIMALS })
  if (value === null) return { rate: null, error: problem === "vacio" ? "Escribe la tasa." : decimalProblemText(problem, input, RATE_DECIMALS) }
  return value === "0" ? { rate: null, error: "La tasa tiene que ser mayor que cero." } : { rate: value, error: null }
}

/** 2 decimales, o 4 (o los que traiga) si hacen falta. Con 3, «1.234» parecería mil doscientos treinta y cuatro. */
export function rateDecimals(value: string): number {
  const used = (value.split(".")[1] ?? "").replace(/0+$/, "").length
  return used <= 2 ? 2 : Math.max(RATE_DECIMALS, used)
}

export const formatRate = (rate: string) => formatAmount(rate, rateDecimals(rate))

const utc = (day: string) => Date.parse(`${day}T00:00:00Z`)

export const ageInDays = (day: string, today: string) => Math.round((utc(today) - utc(day)) / 86_400_000)
export const isStale = (day: string, today: string) => ageInDays(day, today) > STALE_DAYS

/** «23 dic 2026» para un día sin hora. */
export const formatDay = (day: string) => formatDate(`${day}T12:00:00Z`, "UTC")
