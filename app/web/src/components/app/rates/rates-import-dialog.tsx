"use client"
// Importar tasas en dos pasos: la API lee el archivo y dice qué pasará con cada fila; al
// confirmar se le manda el mismo contenido, esta vez para guardarlo.
import { useRef, useState } from "react"
import { UploadIcon } from "lucide-react"
import { toast } from "sonner"
import { SelectField, type Option } from "@/components/ds/forms/fields"
import { FileImport, type ImportColumn, type ImportLabels } from "@/components/ds/forms/file-import"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import type { ImportInput } from "@/lib/api/fx-types"
import { importRates, readRatesFile, toPreviewRow } from "@/lib/fx/import-rates"

const COLUMNS: ImportColumn[] = [
  { key: "date", label: "Fecha" },
  { key: "rate", label: "Tasa" },
]
const LABELS: ImportLabels = { valid: ["nueva", "nuevas"], skipped: ["ya existe", "ya existen"] }

const tasas = (n: number) => (n === 1 ? "1 tasa importada" : `${n} tasas importadas`)

function ImportBody({ series, defaultSeries, onDone }: { series: readonly Option[]; defaultSeries?: string; onDone: () => Promise<void> }) {
  const [seriesKey, setSeriesKey] = useState(defaultSeries ?? null)
  const fileRef = useRef<Pick<ImportInput, "format" | "content"> | null>(null)

  async function preview(file: File) {
    fileRef.current = await readRatesFile(file)
    return (await importRates({ ...fileRef.current, seriesKey: seriesKey!, dryRun: true })).rows.map(toPreviewRow)
  }

  async function confirm() {
    const { created } = await importRates({ ...fileRef.current!, seriesKey: seriesKey!, dryRun: false })
    const name = series.find((s) => s.value === seriesKey)?.label ?? seriesKey
    if (created > 0) toast.success(`${tasas(created)} en ${name}`)
    else toast.info("No se importó ninguna: ya estaban guardadas")
    await onDone()
  }

  return (
    <>
      <SelectField id="import-series" label="Serie" hint="Dónde se guardan las tasas del archivo." options={series} value={seriesKey} onValueChange={setSeriesKey} />
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
        <li>Columnas: fecha, desde, hasta y tasa. Por ejemplo: 2026-12-23, USD, CUP, 420.5</li>
        <li>El CUP va siempre en «hasta»: la tasa dice cuántos CUP vale 1 unidad de la otra moneda.</li>
        <li>En un CSV separado por comas, los decimales van con punto.</li>
        <li>En Excel, las celdas combinadas solo valen en la primera fila.</li>
      </ul>
      {seriesKey ? (
        // Otra serie es otra vista previa: lo que ya existe cambia.
        <FileImport key={seriesKey} columns={COLUMNS} labels={LABELS} accept=".csv,text/csv,.xlsx" label="Arrastra un CSV o un Excel aquí, o pulsa para elegirlo" hint="Archivos .csv o .xlsx de hasta 1,5 MB" read={preview} onConfirm={confirm} />
      ) : (
        <p className="text-sm">Elige la serie para poder subir el archivo.</p>
      )}
    </>
  )
}

export function RatesImportDialog({ series, defaultSeries, onImported }: { series: readonly Option[]; defaultSeries?: string; onImported: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline" disabled={series.length === 0}>
            <UploadIcon aria-hidden />
            Importar
          </Button>
        }
      />
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Importar tasas</DialogTitle>
          <DialogDescription>Antes de guardar verás qué pasará con cada fila. Las tasas que ya existen no se cambian.</DialogDescription>
        </DialogHeader>
        <ImportBody
          series={series}
          defaultSeries={defaultSeries}
          onDone={async () => {
            setOpen(false)
            await onImported()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
