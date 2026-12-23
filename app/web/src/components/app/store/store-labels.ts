// Cómo se dice en pantalla lo que se lee de TioDomin. Lo que no se sabe se dice: nunca sale como 0.
import { formatQty } from "@/components/app/products/products-utils"
import type { PricePoint } from "@/components/ds/market/price-history-chart"
import type { StorePhoto, StoreProduct, StoreRun, StoreStatus } from "@/lib/api/store-types"
import { formatPrice } from "@/lib/format"

export const STATE: Record<StoreStatus["state"], { label: string; text: string; problem: boolean }> = {
  SIN_CONFIGURAR: { label: "Sin configurar", text: "Falta decirle al servidor cuál es la tienda. Lo hace quien administra el servidor: aquí no se escribe ningún dato de acceso.", problem: true },
  CONFIGURACION_INVALIDA: { label: "Mal configurada", text: "La conexión está mal escrita en el servidor. La corrige quien lo administra: aquí no se escribe ningún dato de acceso.", problem: true },
  SIN_LEER: { label: "Lista, sin leer", text: "Todo está preparado, pero todavía no se ha leído la tienda.", problem: false },
  CONECTADA: { label: "Conectada", text: "La tienda se lee cada día, desde las 6:00 de la mañana, hora de Cuba.", problem: false },
  CON_ERROR: { label: "Con fallos", text: "La última lectura falló. Se conserva todo lo leído antes.", problem: true },
}

export const NO_ACCOUNT = "Faltan las credenciales de TioDomin. Se leen los productos, sus precios y si hay o no existencias, pero no cuántas ni los vendidos. Las pone en el servidor quien lo administra: aquí no se escriben ni se ven."

const PARTIAL: Record<NonNullable<StoreRun["catalogState"]>, string> = { COMPLETA: "Completos", PARCIAL: "A medias: falta una parte", SIN_CONFIGURAR: "Sin leer: faltan las credenciales" }
export const readStateText = (state: StoreRun["catalogState"]) => (state ? PARTIAL[state] : undefined)

export function runStatus(run: Pick<StoreRun, "status" | "queued">): string {
  if (run.status === "EN_CURSO") return run.queued ? "En espera" : "Leyendo"
  return run.status === "COMPLETADA" ? "Terminada" : "Falló"
}

export const sentence = (text: string) => {
  const t = text.trim().replace(/\.$/, "")
  return t && `${t[0].toUpperCase()}${t.slice(1)}.`
}

const ERROR_HINT: Record<string, string> = {
  LOGIN_FAILED: "Quien administra el servidor tiene que revisar la cuenta de TioDomin.",
  UNAUTHORIZED: "Quien administra el servidor tiene que revisar la cuenta de TioDomin.",
  FORBIDDEN: "La cuenta de TioDomin no tiene permiso para leer los productos.",
  RATE_LIMITED: "Se vuelve a probar más tarde, más o menos en una hora.",
  NETWORK: "Puede ser algo pasajero: se vuelve a probar más tarde.",
  TIMEOUT: "Puede ser algo pasajero: se vuelve a probar más tarde.",
  SERVER_ERROR: "Es un problema de la tienda en ese momento: se vuelve a probar más tarde.",
  INVALID_RESPONSE: "La tienda puede haber cambiado. Si se repite, avisa a quien administra Chismoso.",
  EMPTY_CATALOG: "No se da por retirado ningún producto.",
}
/** Los fallos iguales, juntos y sin su código. */
export function groupIssues(errors: StoreRun["errors"]) {
  const groups = new Map<string, { message: string; hint: string | null; count: number }>()
  for (const { code, message } of errors) {
    const group = groups.get(message) ?? { message: sentence(message), hint: ERROR_HINT[code] ?? null, count: 0 }
    group.count++
    groups.set(message, group)
  }
  return [...groups.values()]
}

export const PRESENCE: Record<StoreProduct["presence"], string> = { VISIBLE: "A la vista", OCULTO: "Oculto en la tienda", SIN_CONFIRMAR: "Sin confirmar", RETIRADO: "Ya no está" }
export const PRESENCE_OPTIONS = Object.entries(PRESENCE).map(([value, label]) => ({ value, label }))

export const STOCK_OPTIONS = [
  { value: "CON_EXISTENCIAS", label: "Con existencias" },
  { value: "SIN_EXISTENCIAS", label: "Sin existencias" },
  { value: "SIN_CONFIRMAR", label: "Sin confirmar" },
]

const WARNING: Record<string, string> = {
  PRICE_MISSING: "La tienda no dio el precio.",
  PRICE_ZERO: "La tienda dio un precio de cero.",
  PRICE_INVALID: "El precio no se pudo leer.",
  REGULAR_PRICE_UNKNOWN: "No se sabe el precio sin rebaja.",
  CURRENCY_UNVERIFIED: "No se pudo comprobar la moneda, así que el precio no se guardó.",
  CURRENCY_MISMATCH: "El precio parece estar en otra moneda, así que no se guardó.",
  VARIANT_PRICE_UNVERIFIED: "Puede tener variantes: el precio puede ser el de una sola.",
  STOCK_ZERO_UNCERTAIN: "La tienda dice 0 existencias, pero también lo dice cuando no lo sabe.",
  VARIANT_STOCK_UNKNOWN: "Puede tener variantes: la tienda no dice las existencias ni los vendidos del total.",
  STOCK_INVALID: "Las existencias no se pudieron leer.",
  SOLD_INVALID: "Los vendidos no se pudieron leer.",
  STOCK_FROM_EARLIER_READ: "Las existencias son de una lectura anterior del mismo día: puede estar agotado.",
  USD_NO_SERIES: "Sin precio en USD: falta elegir la tasa de Ventas.",
  USD_NO_RATE: "Sin precio en USD: no había tasa para ese día.",
  USD_OUT_OF_RANGE: "Sin precio en USD: el resultado no era válido.",
}
export const warningTexts = (warnings: readonly string[]) => warnings.flatMap((w) => WARNING[w] ?? [])

/** Lo que se paga: un precio, o «de … a …» si depende de la variante. */
export function paidText(photo: StorePhoto | null): string {
  if (!photo?.currency) return "Sin precio"
  const money = (amount: string) => formatPrice({ amount, currency: photo.currency! })
  if (photo.salePrice) return money(photo.salePrice)
  return photo.priceFrom && photo.priceTo ? `De ${money(photo.priceFrom)} a ${money(photo.priceTo)}` : "Sin precio"
}

export function stockText(photo: StorePhoto | null): string {
  if (!photo) return "—"
  if (photo.stock === null) return photo.available === false ? "Puede estar agotado" : photo.available ? "Disponible, sin cantidad" : "No se sabe"
  const qty = formatQty(photo.stock)
  if (photo.warnings.includes("STOCK_FROM_EARLIER_READ")) return `${qty} en una lectura anterior; puede estar agotado`
  return photo.warnings.includes("STOCK_ZERO_UNCERTAIN") ? `${qty}, sin confirmar` : qty
}

const SOLD_NOTE: Record<NonNullable<StorePhoto["soldNote"]>, string> = {
  PRIMERA_FOTO: "Primer día leído",
  HUECO_DE_DIAS: "Faltan días antes",
  SIN_DATO: "Sin dato",
  ACUMULADO_BAJA: "El total de la tienda bajó",
}
export const soldText = (photo: StorePhoto) => (photo.soldInDay === null ? (photo.soldNote ? SOLD_NOTE[photo.soldNote] : "Sin dato") : formatQty(photo.soldInDay))

/**
 * Los puntos de la gráfica, todos en la misma moneda: la de la tienda o, si cambió, USD. Con varios
 * precios se dibuja el más bajo. `omitted`: los días que no se pueden dibujar.
 */
export function storeChart(photos: readonly StorePhoto[]): { points: PricePoint[]; currency: string; omitted: number; ranged: boolean } {
  const priced = photos.filter((p) => p.currency && (p.salePrice ?? p.priceFrom))
  const currencies = new Set(priced.map((p) => p.currency!))
  const inUsd = currencies.size > 1
  const points = priced.flatMap((p) => {
    // El mismo precio en las dos monedas: el único o, si hay varios, el más bajo.
    const price = p.salePrice ? (inUsd ? p.salePriceUsd : p.salePrice) : inUsd ? p.priceFromUsd : p.priceFrom
    return price ? [{ date: p.day, price }] : []
  })
  return { points, currency: inUsd ? "USD" : (priced[0]?.currency ?? "USD"), omitted: photos.length - points.length, ranged: priced.some((p) => !p.salePrice) }
}
