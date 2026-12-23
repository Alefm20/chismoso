// Lo que enseñan las pantallas de emparejar e importar precios, sacado de lo que dice la API.
import type { ImportLabels, ParsedRow } from "@/components/ds/forms/file-import"
import { formatDay } from "@/lib/fx/rates"
import type { MarketImportPreview, MarketImportRow, Suggestion } from "@/lib/api/matching-types"
import { plural, priceText } from "../market/market-utils"

export const IMPORT_LABELS: ImportLabels = { valid: ["fila con datos nuevos", "filas con datos nuevos"], skipped: ["ya estaba", "ya estaban"] }

const STATUS: Record<MarketImportRow["status"], NonNullable<ParsedRow["badge"]>> = {
  NUEVA: { label: "Oferta nueva", variant: "secondary" },
  ACTUALIZA: { label: "Añade a una oferta", variant: "secondary" },
  SIN_CAMBIOS: { label: "Ya estaba", variant: "outline" },
  ERROR: { label: "No se carga", variant: "destructive" },
}
const SELLER: Record<NonNullable<MarketImportRow["seller"]>, string> = { COMPETENCIA: "Competencia", SIN_REGISTRAR: "Tienda sin registrar", PARTICULAR: "Particular" }

/** Una fila del Excel de precios: qué entra, qué se repite y qué falla, con su motivo. */
export function toMarketRow(row: MarketImportRow): ParsedRow {
  const notes = [...(row.pricesToAdd > 1 ? [`Entran ${row.pricesToAdd} precios.`] : []), ...row.warnings.map((w) => `${w}.`)]
  return {
    line: row.row,
    values: {
      sheet: row.sheet,
      title: row.title || "—",
      date: row.date ? formatDay(row.date) : "—",
      // Sin moneda no se puede formatear, pero el número ayuda a encontrar la fila.
      price: row.price && !row.currency ? `${row.price} (sin moneda)` : priceText(row.price, row.currency),
      seller: row.competitor?.name ?? (row.seller ? SELLER[row.seller] : "—"),
    },
    // Siempre algún motivo: sin él la fila contaría como buena.
    errors: row.status === "ERROR" ? (row.errors.length > 0 ? row.errors : ["No se puede cargar"]) : [],
    skip: row.status === "SIN_CAMBIOS",
    badge: STATUS[row.status],
    note: notes.join(" ") || undefined,
  }
}

/** Qué pasará al confirmar, en una frase por asunto. */
export function importSummary(p: MarketImportPreview): string[] {
  if (p.offersToCreate + p.offersToUpdate + p.pricesToAdd === 0) return [p.invalid > 0 ? "No hay nada nuevo que cargar: mira los motivos de las filas con errores." : "No hay nada nuevo que cargar: todo lo del archivo ya estaba."]
  return [
    `Se crean ${plural(p.offersToCreate, "oferta", "ofertas")} y se actualizan ${p.offersToUpdate}.`,
    `${plural(p.pricesToAdd, "precio entra", "precios entran")} en el historial${p.usdMissing > 0 ? `; ${p.usdMissing} sin su equivalente en USD, porque no hay tasa de esa fecha` : ""}.`,
    ...(p.invalid > 0 ? [`${plural(p.invalid, "fila con errores no se carga", "filas con errores no se cargan")}. Corrígelas en el Excel y vuelve a subirlo: lo ya cargado no se repite.`] : []),
  ]
}

/** «95 %»: cuánto se parece, sin llegar nunca a prometer un 100 que no lo es. */
export const likeness = (confidence: Suggestion["confidence"]) => `${Math.floor(Number(confidence) * 100 + 1e-9)} %`
