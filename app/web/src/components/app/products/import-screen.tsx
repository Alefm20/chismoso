"use client"
// Importar productos en dos pasos: la API lee el Excel y dice qué pasará con cada fila; al
// confirmar, crea los nuevos. Los que ya están no se tocan.
import { useState } from "react"
import Link from "next/link"
import { CheckboxField } from "@/components/ds/forms/fields"
import { FileImport, type ImportColumn, type ImportLabels, type ParsedRow } from "@/components/ds/forms/file-import"
import { BackLink, InfoCard } from "@/components/ds/screens/detail-screen"
import { PageHeader } from "@/components/ds/states/page-header"
import { buttonVariants } from "@/components/ui/button"
import { unwrapAction } from "@/lib/api/api-errors"
import type { ImportPreview, ImportResult } from "@/lib/api/catalog-types"
import { cn } from "@/lib/utils"
import { commitImport } from "@/server-actions/products"
import { previewImport, toPreviewRow } from "./import-products"

const COLUMNS: ImportColumn[] = [
  { key: "sku", label: "SKU" },
  { key: "name", label: "Nombre" },
  { key: "stock", label: "Existencias", align: "end" },
  { key: "model", label: "Marca y modelo" },
]
const LABELS: ImportLabels = { valid: ["producto nuevo", "productos nuevos"], skipped: ["ya está", "ya están"] }

type Reading = { preview: ImportPreview; rows: ParsedRow[] }

/** De dónde salió cada dato, para ver enseguida si se leyó la hoja o la columna que no era. */
function WhatWasRead({ preview: { sheet, headerRow, columns } }: { preview: ImportPreview }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="text-muted-foreground">
        Hoja «{sheet}», títulos en la fila {headerRow}. Nombre: «{columns.name}»{columns.sku && ` · SKU: «${columns.sku}»`}
        {columns.stock && ` · Existencias: «${columns.stock}»`}
      </p>
      {!columns.sku && <p>No hay columna de SKU: lo creamos a partir del nombre.</p>}
      {!columns.stock && <p>No hay columna de existencias: los productos se crearán con 0.</p>}
    </div>
  )
}

export function ImportScreen() {
  const [reading, setReading] = useState<Reading | null>(null)
  const [result, setResult] = useState<(ImportResult & { existing: number }) | null>(null)
  const [applyMatches, setApplyMatches] = useState(true)
  const matches = reading?.preview.rows.filter((r) => r.match).length ?? 0

  async function read(file: File) {
    setResult(null)
    setReading(null)
    const preview = await previewImport(file)
    const rows = preview.rows.map(toPreviewRow)
    setReading({ preview, rows })
    return rows
  }

  async function confirm() {
    const { preview, rows } = reading!
    const done = unwrapAction(await commitImport(preview.previewId, applyMatches))
    setResult({ ...done, existing: rows.filter((r) => r.skip).length })
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/products" label="Productos" />
      <PageHeader title="Importar productos" description="Sube tu Excel. Antes de guardar nada verás qué pasará con cada fila." />
      <InfoCard title="Antes de subirlo">
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          <li>
            <strong className="font-medium">Los productos que ya tienes se omiten: su nombre y sus existencias no cambian.</strong> Para cambiarlos, edita cada producto.
          </li>
          <li>Hace falta una fila de títulos con «Nombre» y con «SKU» o «Stock».</li>
          <li>Si tus SKU empiezan por cero, escríbelos como texto en el Excel.</li>
          <li>Las demás columnas del Excel no se leen ni se guardan.</li>
        </ul>
      </InfoCard>
      <FileImport
        columns={COLUMNS}
        labels={LABELS}
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        label="Arrastra tu Excel aquí, o pulsa para elegirlo"
        hint="Un archivo .xlsx de hasta 5 MB y 5000 filas"
        read={read}
        onConfirm={confirm}
        details={
          reading && (
            <>
              <WhatWasRead preview={reading.preview} />
              {matches > 0 && <CheckboxField id="import-matches" label={`Unir los productos a la marca y modelo que hemos reconocido (${matches})`} checked={applyMatches} onCheckedChange={setApplyMatches} />}
            </>
          )
        }
      />
      {result && (
        <div role="status" aria-label="Resultado de la importación">
          <InfoCard
            title="Importación terminada"
            items={[
              { label: "Productos creados", value: result.created },
              { label: "Unidos a su marca y modelo", value: result.matched },
              { label: "Ya estaban, sin cambios", value: result.existing },
              { label: "Con errores, sin importar", value: result.skipped - result.existing },
            ]}
          >
            <Link href="/products" className={cn(buttonVariants({ variant: "outline" }), "w-fit")}>
              Ver los productos
            </Link>
          </InfoCard>
        </div>
      )}
    </div>
  )
}
