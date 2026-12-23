// Importación de productos en el navegador: comprobar el archivo, subirlo y traducir cada fila.
import type { ParsedRow } from "@/components/ds/forms/file-import"
import { ApiError, toApiError } from "@/lib/api/api-errors"
import type { ImportPreview, ImportPreviewRow } from "@/lib/api/catalog-types"
import { formatQty, modelName } from "./products-utils"

/** El mismo tope que la API. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024

export function checkImportFile(file: { name: string; size: number }): string | null {
  if (!/\.xlsx$/i.test(file.name)) return "Tiene que ser un Excel .xlsx. Si es un Excel antiguo (.xls) o un .csv, ábrelo y guárdalo como .xlsx."
  if (file.size === 0) return "El archivo está vacío."
  if (file.size > MAX_IMPORT_BYTES) return "El archivo pasa de 5 MB. Divídelo en varios."
  return null
}

/** Sube un Excel a una de nuestras rutas y devuelve su vista previa. No guarda nada. */
export async function uploadExcel<T>(url: "/api/products/import" | "/api/offers/import", file: File, fields: Record<string, string> = {}): Promise<T> {
  const problem = checkImportFile(file)
  if (problem) throw new ApiError(0, problem)
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) body.append(name, value)
  body.append("file", file)
  let res: Response
  try {
    res = await fetch(url, { method: "POST", body })
  } catch {
    throw new ApiError(0, "No hay conexión con Chismoso. Prueba otra vez.")
  }
  const json: unknown = await res.json().catch(() => null)
  if (!res.ok) throw toApiError(res.status, json, "No se pudo leer el archivo. Prueba otra vez.")
  return json as T
}

/** Paso 1: la API lee el archivo y dice qué pasará con cada fila. No guarda productos. */
export const previewImport = (file: File) => uploadExcel<ImportPreview>("/api/products/import", file)

/** Así marca la API un producto que ya está. Si cambiara el texto, la fila saldría como error: tampoco se importa. */
const EXISTS = "El SKU ya existe en tu catálogo"

/** Los motivos que se dicen mejor de otra forma; los demás llegan claros de la API. */
const REASON: Record<string, string> = {
  [EXISTS]: "Ya tienes un producto con ese SKU.",
  "El stock no es un número": "Las existencias no son un número.",
  "El stock no puede ser negativo": "Las existencias no pueden ser negativas.",
  "El stock es demasiado grande": "Las existencias son una cantidad demasiado grande.",
}

export function toPreviewRow(row: ImportPreviewRow): ParsedRow {
  const exists = row.errors.length === 1 && row.errors[0] === EXISTS
  const failed = row.errors.length > 0 && !exists
  // Si no se pudieron leer, la API manda un cero que no está en el archivo.
  const badStock = row.errors.some((e) => /\bstock\b/i.test(e))
  return {
    line: row.row,
    values: { sku: row.sku || "—", name: row.name || "—", stock: badStock ? "—" : formatQty(row.stockOnHand), model: row.match ? modelName(row.match) : "—" },
    errors: failed ? row.errors.map((e) => REASON[e] ?? e) : [],
    skip: exists,
    badge: failed ? { label: "Error", variant: "destructive" } : exists ? { label: "Ya está", variant: "outline" } : { label: "Nuevo", variant: "secondary" },
    note: exists ? "Se omite: sus existencias no cambian." : row.skuGenerated && !failed ? "SKU creado a partir del nombre." : undefined,
  }
}
