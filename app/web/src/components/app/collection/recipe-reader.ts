// La receta (JSON) contada en frases. Llega como `unknown`: se lee campo a campo y, si no tiene la
// forma esperada, se dice que no se puede explicar en vez de enseñar algo a medias.

type Json = Record<string, unknown>
const record = (v: unknown): Json | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : null)
const str = (v: unknown) => (typeof v === "string" && v ? v : null)
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

const METHOD: Record<string, string> = {
  "json-ld": "De los datos de producto que la web publica para los buscadores.",
  html: "De lo que se ve en sus páginas.",
  "json-api": "De los datos que usa la propia web para pintar sus listados.",
  browser: "De lo que se ve en sus páginas, abriéndolas con un navegador.",
}
const FIELD: Record<string, string> = { title: "Nombre", price: "Precio", currency: "Moneda", sku: "Referencia", brand: "Marca", availability: "Disponibilidad", condition: "Estado (nuevo o usado)", seller: "Vendedor" }
/** Los mismos nombres que usa la lista de canales. */
export const METHOD_LABEL: Record<string, string> = { JSON_LD: "Datos para buscadores", HTML: "Páginas de la web", JSON_API: "Datos de la propia web", BROWSER: "Con navegador" }

export type RecipeSummary = {
  method: string
  /** Por dónde empieza: sus categorías o, si no tiene, las páginas de entrada. */
  places: { name: string; url: string }[]
  paging: string
  opensDetail: boolean
  fields: { name: string; required: boolean; fixed: string | null }[]
  minItems: number | null
  priceRange: { min: string; max: string } | null
  delaySeconds: number | null
  maxPages: number | null
  maxMinutes: number | null
}

function pagingText(p: Json | null): string | null {
  if (p?.type === "none") return "Lee solo esas páginas, sin pasar a las siguientes."
  if (p?.type === "param") return "Pasa las páginas del listado una a una."
  if (p?.type === "next-link") return "Sigue el enlace a la página siguiente hasta que no hay más."
  if (p?.type === "sitemap") return "Saca la lista de productos del mapa que publica la web."
  return null
}

export function readRecipe(json: unknown): RecipeSummary | null {
  const recipe = record(json)
  const method = METHOD[str(recipe?.method) ?? ""]
  const pagination = record(recipe?.pagination)
  const paging = pagingText(pagination)
  const fields = record(recipe?.fields)
  if (!recipe || !method || !paging || !fields) return null

  const entries = list(recipe.entryUrls).flatMap((u) => (str(u) ? [{ name: u as string, url: u as string }] : []))
  const categories = list(recipe.categories).flatMap((c) => {
    const [name, url] = [str(record(c)?.name), str(record(c)?.url)]
    return name && url ? [{ name, url }] : []
  })
  // Con el mapa de la web, las categorías solo sirven para ordenar lo leído.
  const places = pagination?.type === "sitemap" || categories.length === 0 ? entries : categories
  if (places.length === 0) return null

  const validation = record(recipe.validation)
  const limits = record(recipe.limits)
  const range = record(validation?.priceRange)
  const [min, max] = [str(range?.min), str(range?.max)]
  const required = list(validation?.required)
  const delay = num(limits?.delayMs)
  return {
    method,
    places,
    paging,
    opensDetail: record(recipe.item)?.detail === true || pagination?.type === "sitemap",
    fields: Object.entries(FIELD).flatMap(([key, name]) => {
      const source = record(fields[key])
      return source ? [{ name, required: required.includes(key), fixed: source.from === "constant" ? str(source.path) : null }] : []
    }),
    minItems: num(validation?.minItems),
    priceRange: min && max ? { min, max } : null,
    delaySeconds: delay === null ? null : delay / 1000,
    maxPages: num(limits?.maxPages),
    maxMinutes: num(limits?.maxMinutes),
  }
}
