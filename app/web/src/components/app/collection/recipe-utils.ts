// Reglas de la muestra: qué falta, si se puede aprobar y qué cambia entre dos versiones.
import { webAddress } from "@/components/ds/market/source-link"
import type { RecipeTest, RecipeVersion, SampleItem } from "@/lib/api/recipe-types"

export const FIELD_LABEL: Record<"title" | "price" | "currency" | "link" | "sku" | "brand" | "availability" | "condition" | "seller", string> = {
  title: "Nombre", price: "Precio", currency: "Moneda", link: "Enlace", sku: "Referencia", brand: "Marca", availability: "Disponibilidad", condition: "Estado", seller: "Vendedor",
}

/** Sin uno de estos, el precio no se puede comparar ni comprobar. */
export const ESSENTIAL = ["price", "currency", "link"] as const
/** Más de uno de cada diez sin precio, moneda o enlace: no se puede aprobar. */
const MAX_MISSING_PERCENT = 10

const ERROR_TEXT: Record<string, string> = {
  REQUIRED_MISSING: "no aparece en la página",
  AMBIGUOUS: "no está claro si el punto o la coma separa los decimales",
  INVALID: "lo que se leyó no es un valor válido",
  OUT_OF_RANGE: "se sale de los precios normales de esta tienda",
  CURRENCY_CONFLICT: "la página dice otra moneda",
}
export const errorText = (code: string) => ERROR_TEXT[code] ?? "no se pudo leer bien"

export function isMissing(item: SampleItem, field: keyof typeof FIELD_LABEL): boolean {
  if (field === "link") return !webAddress(item.url)
  if (field === "availability") return item.available === null
  // La muestra no trae estos dos: solo se sabe de sus fallos.
  if (field === "condition" || field === "seller") return false
  return !item[field]?.trim()
}
export const fieldErrors = (item: SampleItem, field: string) => item.problems.filter((e) => e.field === field)

export type FieldReport = { field: keyof typeof FIELD_LABEL; affected: number; reasons: { text: string; count: number }[]; blocks: boolean }

/** Los campos con fallos: cuántos productos y por qué. */
export function fieldReports(sample: SampleItem[]): FieldReport[] {
  return (Object.keys(FIELD_LABEL) as FieldReport["field"][]).flatMap((field) => {
    const essential = (ESSENTIAL as readonly string[]).includes(field)
    const reasons = new Map<string, number>()
    let wrong = 0
    let missing = 0
    for (const item of sample) {
      const codes = new Set(fieldErrors(item, field).map((e) => e.code))
      const empty = isMissing(item, field)
      if (empty) missing++
      // Un dato opcional que la tienda no publica no es un fallo.
      if (codes.size === 0 && !(empty && (essential || field === "title"))) continue
      wrong++
      if (codes.size === 0) codes.add("REQUIRED_MISSING")
      for (const code of codes) reasons.set(errorText(code), (reasons.get(errorText(code)) ?? 0) + 1)
    }
    if (wrong === 0) return []
    return [{ field, affected: wrong, blocks: essential && missing * 100 > sample.length * MAX_MISSING_PERCENT, reasons: [...reasons].map(([text, count]) => ({ text, count })) }]
  })
}

/** Por qué no se puede aprobar todavía; vacío si se puede. La API vuelve a comprobarlo. */
export function approvalBlocks(test: RecipeTest | null): string[] {
  if (!test) return ["Todavía no se ha probado."]
  if (test.sample.length === 0) return test.problems.length ? test.problems : ["La prueba no leyó ningún producto."]
  const blocked = fieldReports(test.sample).filter((r) => r.blocks)
  const own = blocked.map((r) => `${FIELD_LABEL[r.field]}: falta en ${test.sample.filter((i) => isMissing(i, r.field)).length} de ${test.sample.length} productos, más del ${MAX_MISSING_PERCENT} %.`)
  if (test.passed) return own
  return [...(test.problems.length ? test.problems : ["La prueba no salió bien."]), ...own]
}

/** La web no deja leerse: no hay nada que ajustar ni que volver a intentar hoy. */
export const isBlockedSite = (test: RecipeTest | null) => test?.stopReason === "BLOCKED"

// ---------- Comparar versiones ----------
export type SampleChange = { url: string; title: string; before: string; after: string }
const priceOf = (i: SampleItem) => (i.price ? `${i.price} ${i.currency ?? "sin moneda"}` : "Sin precio")

/** Los productos que salen en las dos muestras con otro precio, y cuántos coinciden. */
export function compareSamples(before: SampleItem[], after: SampleItem[]): { common: number; changes: SampleChange[] } {
  const old = new Map(before.flatMap((i) => (i.url ? [[i.url, i] as const] : [])))
  const pairs = after.flatMap((i) => {
    const was = i.url ? old.get(i.url) : undefined
    return was && i.url ? [{ url: i.url, title: i.title ?? was.title ?? "Sin nombre", before: priceOf(was), after: priceOf(i) }] : []
  })
  return { common: pairs.length, changes: pairs.filter((p) => p.before !== p.after) }
}

/** Lo que espera una decisión: la más nueva sin aprobar, si es posterior a la que está en uso. */
export function pendingVersion(versions: RecipeVersion[]): RecipeVersion | null {
  const active = versions.find((v) => v.isActive)
  const open = versions.filter((v) => (v.status === "BORRADOR" || v.status === "PROPUESTA") && v.version > (active?.version ?? 0))
  return open.sort((a, b) => b.version - a.version)[0] ?? null
}
