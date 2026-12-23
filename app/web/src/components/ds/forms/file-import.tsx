"use client"
// Importación de un archivo sobre el dropzone del kit: vista previa en tabla, con el estado
// de cada fila, antes de confirmar. Lee el CSV aquí (`validate`) o deja que lo lea el
// servidor (`read`), que es la única forma de admitir .xlsx.

import { useRef, useState, type ComponentProps, type ReactNode } from "react"
import { FileWarningIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DataPagination } from "@/components/ui/data-pagination"
import { Dropzone } from "@/components/ui/dropzone"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ApiError, errorMessage } from "@/lib/api/api-errors"
import { cn } from "@/lib/utils"

export type ImportRow = Record<string, string>
export type ParsedRow = {
  line: number
  values: ImportRow
  errors: string[]
  /** Correcta, pero no hay que importarla (p. ej. ya existe). */
  skip?: boolean
  /** Estado de la fila y aclaración, además de los errores. */
  badge?: { label: string; variant: ComponentProps<typeof Badge>["variant"] }
  note?: string
}
export type ImportColumn = { key: string; label: string; align?: "start" | "end" }
/** Cómo se llaman las filas que se importan y las que se saltan: [una, varias]. */
export type ImportLabels = { valid: readonly [string, string]; skipped: readonly [string, string] }

const LABELS: ImportLabels = { valid: ["válidas", "válidas"], skipped: ["sin cambios", "sin cambios"] }

/** CSV sencillo: separador «;» o «,» (el que aparezca en la cabecera), comillas dobles. */
export function parseCsv(text: string): { headers: string[]; rows: ImportRow[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "")
  if (lines.length === 0) return { headers: [], rows: [] }
  const sep = lines[0].includes(";") ? ";" : ","
  const split = (line: string) => {
    const out: string[] = []
    let cur = ""
    let quoted = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          cur += '"'
          i++
        } else quoted = !quoted
      } else if (ch === sep && !quoted) {
        out.push(cur.trim())
        cur = ""
      } else cur += ch
    }
    out.push(cur.trim())
    return out
  }
  const headers = split(lines[0])
  const rows = lines.slice(1).map((l) => {
    const cells = split(l)
    return Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""]))
  })
  return { headers, rows }
}

export function validateRows(rows: ImportRow[], validate: (row: ImportRow) => string[]): ParsedRow[] {
  // line: número de línea del archivo (la 1 es la cabecera).
  return rows.map((values, i) => ({ line: i + 2, values, errors: validate(values) }))
}

type Reader =
  /** El navegador lee el CSV y valida cada fila. */
  | { validate: (row: ImportRow) => string[]; read?: undefined }
  /** El servidor lee el archivo (también .xlsx) y devuelve las filas con su estado. Si no puede, lanza ApiError. */
  | { read: (file: File) => Promise<ParsedRow[]>; validate?: undefined }

const Details = ({ render, reread }: { render: (reread: () => void) => ReactNode; reread: () => void }) => render(reread)

export function FileImport({
  columns: rawColumns,
  validate,
  read,
  onConfirm,
  accept = ".csv,text/csv",
  label = "Arrastra un CSV aquí",
  hint,
  labels = LABELS,
  maxPreview = 20,
  details,
}: {
  columns: readonly (string | ImportColumn)[]
  /**
   * Importa las filas válidas. Devuelve la promesa: hasta que termine no se puede repetir. Al
   * terminar se quita la vista previa; si lanza (unwrapAction), sigue ahí con el fallo.
   */
  onConfirm: (rows: ImportRow[]) => void | Promise<void>
  accept?: string
  label?: string
  hint?: string
  labels?: ImportLabels
  /** Filas por página de la vista previa. */
  maxPreview?: number
  /**
   * Con la vista previa a la vista, entre el resumen y la tabla: qué se leyó, opciones… Como
   * función recibe `reread`, que vuelve a leer el mismo archivo (p. ej. con otra moneda).
   */
  details?: ReactNode | ((reread: () => void) => ReactNode)
} & Reader) {
  const columns = rawColumns.map((c): ImportColumn => (typeof c === "string" ? { key: c, label: c } : c))
  const [file, setFile] = useState<File | null>(null)
  const fileName = file?.name
  const [parsed, setParsed] = useState<ParsedRow[] | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [page, setPage] = useState(1)

  const [reading, setReading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // El estado no basta: el segundo clic puede llegar antes de que el botón se bloquee.
  const busyRef = useRef(false)

  async function confirm(rows: ImportRow[]) {
    if (busyRef.current) return
    busyRef.current = true
    setImporting(true)
    setFailure(null)
    try {
      await onConfirm(rows)
      setParsed(null)
    } catch (err) {
      setFailure(errorMessage(err))
    } finally {
      busyRef.current = false
      setImporting(false)
    }
  }

  async function readCsv(file: File, check: (row: ImportRow) => string[]) {
    const { headers, rows } = parseCsv(await file.text())
    const missing = columns.filter((c) => !headers.includes(c.key))
    if (missing.length > 0) throw new ApiError(0, `Faltan columnas: ${missing.map((c) => c.key).join(", ")}`)
    return validateRows(rows, check)
  }

  async function onFile(file: File) {
    if (busyRef.current) return
    busyRef.current = true
    setFailure(null)
    setFileError(null)
    setParsed(null)
    setPage(1)
    setFile(file)
    setReading(true)
    try {
      const rows = await (read ? read(file) : readCsv(file, validate))
      // Los errores primero: entre miles de filas no se encontrarían.
      setParsed([...rows].sort((a, b) => Number(b.errors.length > 0) - Number(a.errors.length > 0)))
    } catch (err) {
      setFileError(errorMessage(err))
    } finally {
      busyRef.current = false
      setReading(false)
    }
  }

  const withErrors = parsed?.filter((r) => r.errors.length > 0).length ?? 0
  const valid = parsed?.filter((r) => r.errors.length === 0 && !r.skip) ?? []
  const skipped = (parsed?.length ?? 0) - withErrors - valid.length
  const count = (n: number, [one, many]: readonly [string, string]) => `${n} ${n === 1 ? one : many}`

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Dropzone accept={accept} disabled={importing || reading} onFileSelected={(file) => void onFile(file)} className={parsed ? "py-4" : undefined} label={label} hint={hint ?? `Columnas: ${columns.map((c) => c.label).join(", ")}`} />
      <p role="status" className={reading ? "text-sm text-muted-foreground" : "sr-only"}>
        {reading ? `Leyendo ${fileName}…` : ""}
      </p>
      {fileError && (
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <FileWarningIcon aria-hidden className="size-4 shrink-0" /> {fileName}: {fileError}
        </p>
      )}
      {parsed && (
        <>
          <p aria-live="polite" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium break-all">{fileName}</span>
            <Badge variant="secondary">{count(valid.length, labels.valid)}</Badge>
            {skipped > 0 && <Badge variant="outline">{count(skipped, labels.skipped)}</Badge>}
            {withErrors > 0 && <Badge variant="destructive">{withErrors} con errores</Badge>}
          </p>
          {typeof details === "function" ? <Details render={details} reread={() => file && void onFile(file)} /> : details}
          <Table aria-label="Vista previa de la importación" containerClassName="max-h-80">
            <TableHeader>
              <TableRow>
                <TableHead align="end">Fila</TableHead>
                {columns.map((c) => (
                  <TableHead key={c.key} align={c.align}>
                    {c.label}
                  </TableHead>
                ))}
                <TableHead>{read ? "Estado" : "Errores"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {parsed.slice((page - 1) * maxPreview, page * maxPreview).map((r, i) => (
                // El número de fila se repite entre hojas.
                <TableRow key={i} data-invalid={r.errors.length > 0 || undefined} className="data-invalid:bg-destructive/5">
                  <TableCell align="end" className="tabular-nums">{r.line}</TableCell>
                  {columns.map((c) => (
                    <TableCell key={c.key} align={c.align} className={cn("max-sm:whitespace-normal", c.align === "end" && "tabular-nums")}>
                      {r.values[c.key]}
                    </TableCell>
                  ))}
                  <TableCell className="min-w-32 whitespace-normal sm:min-w-48">
                    <span className="flex flex-col items-start gap-1">
                      {r.badge && <Badge variant={r.badge.variant}>{r.badge.label}</Badge>}
                      {r.note && <span className="text-xs">{r.note}</span>}
                      {r.errors.length > 0 && <span className="text-destructive">{r.errors.join(" · ")}</span>}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {parsed.length > maxPreview && <DataPagination page={page} pageSize={maxPreview} total={parsed.length} itemLabel="filas" onPageChange={setPage} />}
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={valid.length === 0 || importing} onClick={() => void confirm(valid.map((r) => r.values))}>
              {importing ? "Importando…" : labels === LABELS ? `Importar ${valid.length} filas válidas` : `Importar ${count(valid.length, labels.valid)}`}
            </Button>
            <Button variant="ghost" disabled={importing} onClick={() => setParsed(null)}>
              Cancelar
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
