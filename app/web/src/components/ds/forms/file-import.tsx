"use client"
// Importación de archivo (CSV) sobre el dropzone del kit: vista previa
// en tabla y errores por fila antes de confirmar.

import { useRef, useState } from "react"
import { FileWarningIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dropzone } from "@/components/ui/dropzone"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { errorMessage } from "@/lib/api/api-errors"

export type ImportRow = Record<string, string>
export type ParsedRow = { line: number; values: ImportRow; errors: string[] }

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

export function FileImport({
  columns,
  validate,
  onConfirm,
  accept = ".csv,text/csv",
  maxPreview = 20,
}: {
  columns: string[]
  validate: (row: ImportRow) => string[]
  /**
   * Importa las filas válidas. Devuelve la promesa: hasta que termine no se puede repetir. Al
   * terminar se quita la vista previa; si lanza (unwrapAction), sigue ahí con el fallo.
   */
  onConfirm: (rows: ImportRow[]) => void | Promise<void>
  accept?: string
  maxPreview?: number
}) {
  const [fileName, setFileName] = useState<string | null>(null)
  const [parsed, setParsed] = useState<ParsedRow[] | null>(null)
  const [headerError, setHeaderError] = useState<string | null>(null)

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

  async function onFile(file: File) {
    setFailure(null)
    setFileName(file.name)
    const { headers, rows } = parseCsv(await file.text())
    const missing = columns.filter((c) => !headers.includes(c))
    if (missing.length > 0) {
      setHeaderError(`Faltan columnas: ${missing.join(", ")}`)
      setParsed(null)
      return
    }
    setHeaderError(null)
    setParsed(validateRows(rows, validate))
  }

  const withErrors = parsed?.filter((r) => r.errors.length > 0).length ?? 0
  const valid = parsed ? parsed.length - withErrors : 0

  return (
    <div className="flex flex-col gap-3">
      <Dropzone accept={accept} disabled={importing} onFileSelected={onFile} label="Arrastra un CSV aquí" hint={`Columnas: ${columns.join(", ")}`} />
      {headerError && (
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <FileWarningIcon aria-hidden className="size-4" /> {fileName}: {headerError}
        </p>
      )}
      {parsed && (
        <>
          <p aria-live="polite" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{fileName}</span>
            <Badge variant="secondary">{valid} válidas</Badge>
            {withErrors > 0 && <Badge variant="destructive">{withErrors} con errores</Badge>}
          </p>
          <Table aria-label="Vista previa de la importación" containerClassName="max-h-80">
            <TableHeader>
              <TableRow>
                <TableHead align="end">Fila</TableHead>
                {columns.map((c) => (
                  <TableHead key={c}>{c}</TableHead>
                ))}
                <TableHead>Errores</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {parsed.slice(0, maxPreview).map((r) => (
                <TableRow key={r.line} data-invalid={r.errors.length > 0 || undefined} className="data-invalid:bg-destructive/5">
                  <TableCell align="end" className="tabular-nums">{r.line}</TableCell>
                  {columns.map((c) => (
                    <TableCell key={c}>{r.values[c]}</TableCell>
                  ))}
                  <TableCell className="text-destructive">{r.errors.join(" · ")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              disabled={valid === 0 || importing}
              onClick={() => void confirm(parsed.filter((r) => r.errors.length === 0).map((r) => r.values))}
            >
              {importing ? "Importando…" : `Importar ${valid} filas válidas`}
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
