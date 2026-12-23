// Lo que comparten las pantallas de productos: permisos, cantidades, los datos que se piden de
// cada tipo de producto (los define la API, no el código) y las categorías.
import type { Option } from "@/components/ds/forms/fields"
import type { Permission } from "@/components/ds/permissions/permissions"
import type { Category, Market, Product } from "@/lib/api/catalog-types"
import { decimalProblemText, formatAmount, isDecimalString, parseDecimal } from "@/lib/format"

/**
 * Cambiar, archivar o recuperar lo que comparten todos los productos (categorías, marcas y
 * modelos). Compras puede crearlos, pero no esto. El mismo criterio que la API.
 */
const CHANGE_SHARED: Permission = "catalogo.maestro"

/** El único sitio donde se dice qué permiso pide cada acción. */
export const CATALOG_PERMISSION = {
  product: { create: "catalogo.editar", update: "catalogo.editar", archive: "catalogo.editar", import: "catalogo.editar" },
  category: { create: "catalogo.editar", update: CHANGE_SHARED, archive: CHANGE_SHARED },
  model: { create: "catalogo.editar", update: CHANGE_SHARED, archive: CHANGE_SHARED },
  market: { update: "catalogo.maestro" },
} as const satisfies Record<string, Record<string, Permission>>

// ---------- Cantidades: texto decimal, hasta 4 decimales ----------
const MAX_FRACTION = 4

/** «1600.5000» → «1,600.5». */
export const formatQty = (value: string | null | undefined): string => (value ? formatAmount(value, 0, MAX_FRACTION) : "—")

const STORE_STOCK = { HAY: "Hay", NO_HAY: "No hay", SIN_CONFIRMAR: "Sin confirmar" } as const

/** Las de un producto unido a TioDomin las dice la tienda; lo que no se sabe no sale como 0. */
export function stockLabel({ store, stockOnHand }: Pick<Product, "store" | "stockOnHand">): string {
  if (!store) return formatQty(stockOnHand)
  return store.stock.state === "HAY" && store.stock.quantity !== null ? formatQty(store.stock.quantity) : STORE_STOCK[store.stock.state]
}

/** La marca de los que salen de la tienda, y si allí ya no se ven. */
export function storeMark(store: NonNullable<Product["store"]>): string {
  return store.presence === "RETIRADO" ? "Ya no está en TioDomin" : store.presence === "OCULTO" ? "Oculto en TioDomin" : "De TioDomin"
}

/** Para el campo de editar: sin miles, y sin que «1.234» se pueda leer como mil doscientos. */
export function editableQty(value: string): string {
  const [int, frac = ""] = value.split(".")
  const short = frac.replace(/0+$/, "")
  return short ? `${int}.${short.length === 3 ? `${short}0` : short}` : int
}

export function readQty(input: string): { value: string; error?: undefined } | { value?: undefined; error: string } {
  if (input.trim() === "") return { value: "0" }
  const { value, problem } = parseDecimal(input, { maxFraction: MAX_FRACTION })
  return value === null ? { error: decimalProblemText(problem, input, MAX_FRACTION) } : { value }
}

/** «550.0000» y «USD/W» → «550 W». Si falta el dato lo dice: sin él no hay precio por medida. */
export function measure(qty: string | null, comparableUnit: string): string {
  const unit = comparableUnit.slice(comparableUnit.indexOf("/") + 1)
  if (qty !== null) return `${formatQty(qty)} ${unit}`
  return unit === "kWh" ? "Falta la capacidad (kWh)" : `Falta el dato (${unit})`
}

// ---------- Datos de cada tipo de producto ----------
const TYPES = ["number", "integer", "string", "boolean", "array"] as const
type RawProperty = { type?: string; title?: string; enum?: string[]; minimum?: number; items?: { type?: string } }
export type AttributeField = {
  key: string
  label: string
  type: (typeof TYPES)[number]
  required: boolean
  /** Con este dato se comparan los precios. */
  comparable: boolean
  options?: string[]
  allowNegative: boolean
  numericItems: boolean
}

export function attributeFields(schema: Record<string, unknown> | undefined): AttributeField[] {
  const required = Array.isArray(schema?.required) ? schema.required : []
  return Object.entries((schema?.properties ?? {}) as Record<string, RawProperty>).flatMap(([key, p]) => {
    const type = TYPES.find((t) => t === p.type)
    if (!type) return []
    return {
      key,
      label: p.title ?? key,
      type,
      required: required.includes(key),
      comparable: schema?.["x-comparable"] === key,
      options: p.enum,
      allowNegative: p.minimum === undefined || p.minimum < 0,
      numericItems: p.items?.type === "number",
    }
  })
}

/** Nombre del campo en el formulario, el mismo con el que la API devuelve su error. */
export const attributeName = (key: string) => `attributes.${key}`

const splitList = (raw: string) => raw.split(",").map((s) => s.trim()).filter(Boolean)

/** Lo escrito en el formulario → datos para la API, con el error de cada campo. */
export function readAttributes(fields: readonly AttributeField[], values: Record<string, string>) {
  const attributes: Record<string, unknown> = {}
  const errors: Record<string, string> = {}
  for (const f of fields) {
    const raw = (values[f.key] ?? "").trim()
    const fail = (message: string) => (errors[attributeName(f.key)] = message)
    if (raw === "") {
      if (f.required) fail("Campo obligatorio")
    } else if (f.type === "number" || f.type === "integer") {
      // Un dato técnico (W, páginas), no un importe: la API lo espera como número. Con 11 enteros
      // y 4 decimales cabe exacto.
      const maxFraction = f.type === "integer" ? 0 : MAX_FRACTION
      const { value, problem } = parseDecimal(raw, { maxFraction, maxInteger: 11, allowNegative: f.allowNegative })
      if (value === null) fail(decimalProblemText(problem, raw, maxFraction))
      else attributes[f.key] = Number(value)
    } else if (f.type === "boolean") {
      attributes[f.key] = raw === "true"
    } else if (f.type === "array") {
      const items = splitList(raw)
      const numbers = items.map((i) => parseDecimal(i, { maxFraction: MAX_FRACTION, maxInteger: 11, allowNegative: true }).value)
      if (!f.numericItems) attributes[f.key] = items
      else if (numbers.includes(null)) fail("Escribe solo números, separados por comas. Los decimales, con punto.")
      else attributes[f.key] = numbers.map(Number)
    } else {
      attributes[f.key] = raw
    }
  }
  return { attributes, errors }
}

/** El valor guardado, tal como se escribe en el campo. */
export function attributeInput(value: unknown): string {
  if (value === undefined || value === null) return ""
  if (Array.isArray(value)) return value.join(", ")
  const text = String(value)
  return typeof value === "number" && isDecimalString(text) ? editableQty(text) : text
}

/** El valor guardado, para leerlo. */
export function attributeText(value: unknown): string {
  if (value === undefined || value === null) return "—"
  if (typeof value === "boolean") return value ? "Sí" : "No"
  if (Array.isArray(value)) return value.join(", ")
  const text = String(value)
  return typeof value === "number" && isDecimalString(text) ? formatQty(text) : text
}

// ---------- Marcas, modelos y categorías ----------
export const modelName = (m: { brand: string; model: string }) => `${m.brand} ${m.model}`

/** La categoría y todo lo que cuelga de ella. */
export const subtreeOf = (categories: readonly Category[], root: Category) => categories.filter((c) => c.id === root.id || c.path.startsWith(`${root.path}/`))

/** «Inversores › Híbridos» por la ruta de cada categoría. */
export function categoryLabels(categories: readonly Category[]): Map<string, string> {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const label = (c: Category): string => {
    const parent = c.parentId ? byId.get(c.parentId) : undefined
    return parent ? `${label(parent)} › ${c.name}` : c.name
  }
  return new Map(categories.map((c) => [c.path, label(c)]))
}

/** Opciones de categoría: las de un tipo de producto o, sin él, las de todos con su tipo delante. */
export function categoryOptions(categories: readonly Category[], markets: readonly Market[], marketKey?: string | null): Option[] {
  const labels = categoryLabels(categories)
  const typeOf = (key: string) => markets.find((m) => m.key === key)?.name ?? key
  return categories
    .filter((c) => !marketKey || c.marketKey === marketKey)
    .map((c) => ({ value: c.id, label: marketKey ? labels.get(c.path)! : `${typeOf(c.marketKey)} › ${labels.get(c.path)}` }))
}

export const marketOptions = (markets: readonly Market[]): Option[] => markets.map((m) => ({ value: m.key, label: m.name }))
