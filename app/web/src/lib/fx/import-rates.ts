// Importación de tasas en el navegador: leer el archivo, mandarlo y traducir cada fila.
import type { ParsedRow } from "@/components/ds/forms/file-import"
import { ApiError, toApiError } from "@/lib/api/api-errors"
import type { ImportInput, ImportResult, ImportRow } from "@/lib/api/fx-types"
import { isDayKey } from "@/lib/date"
import { compareDecimal, isDecimalString } from "@/lib/format/decimal"
import { formatDay, formatRate } from "./rates"

/** El mismo tope que la API: en base64 son los 2.000.000 de caracteres que admite. */
export const MAX_FILE_BYTES = 1_500_000

export async function readRatesFile(file: File): Promise<Pick<ImportInput, "format" | "content">> {
  const extension = /\.(csv|xlsx)$/i.exec(file.name)?.[1].toLowerCase()
  if (!extension) throw new ApiError(0, "Tiene que ser un archivo .csv o .xlsx. Si es un Excel antiguo (.xls), guárdalo como .xlsx.")
  if (file.size === 0) throw new ApiError(0, "El archivo está vacío.")
  if (file.size > MAX_FILE_BYTES) throw new ApiError(0, "El archivo pasa de 1,5 MB. Divídelo en varios.")
  if (extension === "csv") return { format: "csv", content: await file.text() }
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ""
  // A trozos: con el archivo entero habría demasiados argumentos.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { format: "xlsx", content: btoa(binary) }
}

export async function importRates(input: ImportInput): Promise<ImportResult> {
  let res: Response
  try {
    res = await fetch("/api/rates/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })
  } catch {
    throw new ApiError(0, "No hay conexión con Chismoso. Prueba otra vez.")
  }
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) throw toApiError(res.status, body, "No se pudo leer el archivo. Prueba otra vez.")
  return body as ImportResult
}

/** El motivo de cada fila en palabras de todos los días. Los que faltan llevan el texto de la API. */
const ROW_ERROR: Record<string, string> = {
  FX_ROW_CELLS: "La tasa parece partida por su coma, o la fila tiene celdas de más. En un CSV separado por comas, escribe los decimales con punto: 420.5.",
  FX_INVALID_DATE: "La fecha no vale. Escríbela como año-mes-día: 2026-12-23.",
  FX_INVALID_CURRENCY: "La moneda no vale. Usa sus tres letras: USD, EUR, MLC o CUP.",
  FX_SAME_CURRENCY: "Las dos monedas son la misma.",
  FX_CUP_ORIGIN: "Está al revés: el CUP va siempre en «hasta». Pon cuántos CUP vale 1 unidad de la otra moneda.",
  FX_AMBIGUOUS_RATE: "No se sabe si son miles o decimales. Escribe 1234 si son miles, o 1.2340 si son decimales.",
  FX_INVALID_RATE: "La tasa no vale. Tiene que ser un número mayor que cero, con 4 decimales como mucho.",
  FX_OPPOSITE_DIRECTION: "Estas dos monedas ya están guardadas, o vienen en el archivo, en el sentido contrario. Deja uno solo.",
  FX_DUPLICATE_ROW: "Está repetida: ya hay otra fila con la misma fecha y las mismas monedas.",
}

const BADGE = {
  NUEVA: { label: "Nueva", variant: "secondary" },
  EXISTE: { label: "Ya existe", variant: "outline" },
  ERROR: { label: "Error", variant: "destructive" },
} as const satisfies Record<ImportRow["status"], ParsedRow["badge"]>

function existingNote({ rate, storedRate }: ImportRow): string {
  if (storedRate === null || rate === null || compareDecimal(rate, storedRate) === 0) return "Con la misma tasa."
  return `Está guardada con otra tasa: ${formatRate(storedRate)}. El archivo no la cambia; si está mal, corrígela en la lista.`
}

export function toPreviewRow(row: ImportRow): ParsedRow {
  const { line, status, date, from, to, rate } = row
  const readable = status !== "ERROR" && rate !== null && isDecimalString(rate)
  return {
    line,
    values: {
      date: date === null ? "—" : isDayKey(date) ? formatDay(date) : date,
      // Con error se enseña lo que trae el archivo, sin interpretarlo.
      rate: readable ? `1 ${from} = ${formatRate(rate)} ${to}` : `${from ?? "?"} → ${to ?? "?"}: ${rate ?? "—"}`,
    },
    errors: status === "ERROR" ? [ROW_ERROR[row.errorCode ?? ""] ?? row.error ?? "Esta fila no se puede importar."] : [],
    skip: status === "EXISTE",
    badge: BADGE[status],
    note: status === "EXISTE" ? existingNote(row) : undefined,
  }
}
