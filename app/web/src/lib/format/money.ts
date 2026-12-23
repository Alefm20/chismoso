// Dinero con el importe en texto decimal y formato es-CU (1,234.56 USD).
import { compareDecimal, formatDecimalWith, isDecimalString, LOCALE, parseDecimal, type DecimalProblem } from "./decimal"

export type Money = { amount: string; currency: string }

export const CURRENCIES = ["CUP", "USD", "EUR", "MLC"] as const

/** Decimales de la moneda (ISO 4217). El MLC no es ISO y va como el USD. */
export function currencyDigits(currency: string): number {
  return currency === "MLC" ? 2 : (new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2)
}

export type ParsedMoney = { money: Money; problem: null } | { money: null; problem: DecimalProblem }

/** «1234,56 USD», «USD 1.234,56» o, con `defaultCurrency`, solo «1234,56». */
export function parseMoney(input: string, defaultCurrency?: string): ParsedMoney {
  const [, before, number, after] = /^([A-Za-z]{3}(?![A-Za-z]))?([^A-Za-z]*)([A-Za-z]{3})?$/.exec(input.trim()) ?? []
  const currency = (before ?? after ?? defaultCurrency)?.toUpperCase()
  if (number === undefined || (before && after) || !currency) return { money: null, problem: "invalido" }
  const { value, problem } = parseDecimal(number, { maxFraction: currencyDigits(currency) })
  return value === null ? { money: null, problem } : { money: { amount: value, currency }, problem: null }
}

/** «33,300.00 CUP». Con el código y no con «$», que vale para el CUP y para el USD. */
export function formatMoney({ amount, currency }: Money, fractionDigits = currencyDigits(currency)): string {
  return `${formatAmount(amount, fractionDigits)}\u00a0${currency}`
}

/** Un precio para leerlo: 2 decimales, o 4 si vale menos de 1 y los usa («0.0350 USD»), que con 2 sería otro. */
export function formatPrice(money: Money): string {
  const used = (money.amount.split(".")[1] ?? "").replace(/0+$/, "").length
  return formatMoney(money, used > 2 && compareDecimal(money.amount, "1") < 0 ? 4 : undefined)
}

/** Solo el número, sin la moneda. */
export function formatAmount(amount: string, minFraction = 2, maxFraction = minFraction): string {
  if (!isDecimalString(amount)) throw new Error(`Importe no válido: ${amount}`)
  return formatDecimalWith(new Intl.NumberFormat(LOCALE, { minimumFractionDigits: minFraction, maximumFractionDigits: maxFraction }), amount)
}
