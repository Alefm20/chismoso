"use client"
// Importar los Excel de precios de la competencia en dos pasos: la API lee el archivo y dice qué
// pasará con cada fila; solo al confirmar se guardan ofertas y precios.
import { useRef, useState } from "react"
import Link from "next/link"
import { CheckboxField, SelectField } from "@/components/ds/forms/fields"
import { FileImport, type ImportColumn } from "@/components/ds/forms/file-import"
import { BackLink, InfoCard } from "@/components/ds/screens/detail-screen"
import { PageHeader } from "@/components/ds/states/page-header"
import { buttonVariants } from "@/components/ui/button"
import { ApiError, unwrapAction } from "@/lib/api/api-errors"
import type { MarketImportPreview, MarketImportResult } from "@/lib/api/matching-types"
import { formatAmount, CURRENCIES } from "@/lib/format"
import { cn } from "@/lib/utils"
import { commitMarketImport } from "@/server-actions/matching"
import { plural } from "../market/market-utils"
import { uploadExcel } from "../products/import-products"
import { IMPORT_LABELS, importSummary, toMarketRow } from "./matching-utils"

const COLUMNS: ImportColumn[] = [
  { key: "sheet", label: "Hoja" },
  { key: "title", label: "Oferta" },
  { key: "date", label: "Fecha" },
  { key: "price", label: "Precio", align: "end" },
  { key: "seller", label: "Vendedor" },
]
const FORMAT = { PRECIOS: "Precios de la competencia", REVOLICO: "Ofertas de Revolico" } as const

function WhatWasRead({ preview: p }: { preview: MarketImportPreview }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      {importSummary(p).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <p className="text-muted-foreground">
        Leído como «{FORMAT[p.format]}». {p.sheets.length === 1 ? "Hoja" : "Hojas"}: {p.sheets.join(", ")}.{p.ignoredSheets.length > 0 && ` No se han leído: ${p.ignoredSheets.join(", ")}.`}
      </p>
      {p.fileRate && <p className="text-muted-foreground">El archivo anota una tasa de {formatAmount(p.fileRate)} CUP por USD. No se usa: los precios se pasan a USD con las tasas de tu empresa.</p>}
    </div>
  )
}

export function MarketImportScreen() {
  const [preview, setPreview] = useState<MarketImportPreview | null>(null)
  const [result, setResult] = useState<MarketImportResult | null>(null)
  const [createCompetitors, setCreateCompetitors] = useState(false)
  const [currency, setCurrency] = useState<string | null>(null)
  // La moneda es de un archivo: con otro distinto se vuelve a preguntar.
  const chosen = useRef<{ file: File | null; currency: string | null }>({ file: null, currency: null })

  async function read(file: File) {
    if (chosen.current.file !== file) {
      chosen.current = { file, currency: null }
      setCurrency(null)
      setCreateCompetitors(false)
    }
    setResult(null)
    setPreview(null)
    const next = await uploadExcel<MarketImportPreview>("/api/offers/import", file, chosen.current.currency ? { currency: chosen.current.currency } : {})
    setPreview(next)
    return next.rows.map(toMarketRow)
  }

  async function confirm() {
    const done = unwrapAction(await commitMarketImport(preview!.previewId, createCompetitors))
    // A medias: la vista previa se queda y se dice cómo seguir.
    if (!done.complete) throw new ApiError(0, done.message ?? "La carga quedó a medias. Confirma otra vez para seguir donde se quedó.")
    setResult(done)
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/offers" label="Ofertas" />
      <PageHeader title="Importar precios" description="Sube un Excel con precios de la competencia. Antes de guardar nada verás qué pasará con cada fila." />
      <InfoCard title="Antes de subirlo">
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
          <li>
            <strong className="font-medium">Puedes subir el mismo archivo dos veces:</strong> lo que ya estaba no se repite.
          </li>
          <li>Precios de la competencia: columnas Fecha, Producto, Vendedor y Precio.</li>
          <li>Ofertas de Revolico: columnas Marca, Modelo, Precio, Moneda, Fecha anuncio y Anuncio.</li>
          <li>Los teléfonos se guardan cifrados y no se enseñan aquí.</li>
        </ul>
      </InfoCard>
      <FileImport
        columns={COLUMNS}
        labels={IMPORT_LABELS}
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        label="Arrastra tu Excel aquí, o pulsa para elegirlo"
        hint="Un archivo .xlsx de hasta 5 MB y 5000 filas"
        read={read}
        onConfirm={confirm}
        details={(reread) =>
          preview && (
            <>
              <WhatWasRead preview={preview} />
              {(preview.needsCurrency || currency) && (
                <SelectField
                  id="import-currency"
                  label="Moneda de los precios que no la dicen"
                  hint={currency ? "Se aplica a todos los precios sin moneda de este archivo." : "Hay precios sin moneda y no se cargarán. Si todos están en la misma, elígela y se vuelve a leer el archivo."}
                  options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                  value={currency}
                  onValueChange={(next) => {
                    chosen.current.currency = next
                    setCurrency(next)
                    reread()
                  }}
                  className="max-w-md"
                />
              )}
              {preview.unregisteredSellers > 0 && (
                <CheckboxField
                  id="import-competitors"
                  label={`Crear como competencias las tiendas sin registrar (${preview.unregisteredSellers})`}
                  checked={createCompetitors}
                  onCheckedChange={setCreateCompetitors}
                />
              )}
            </>
          )
        }
      />
      {result && (
        <div role="status" aria-label="Resultado de la importación">
          <InfoCard
            title="Importación terminada"
            items={[
              { label: "Ofertas nuevas", value: result.offersCreated },
              { label: "Ofertas actualizadas", value: result.offersUpdated },
              { label: "Precios añadidos al historial", value: result.pricesAdded },
              { label: "De ellos, sin equivalente en USD", value: result.usdMissing },
              { label: "Competencias creadas", value: result.competitorsCreated },
              { label: "Filas con errores, sin cargar", value: result.skipped },
            ]}
          >
            <p className="text-sm">
              {result.suggestions > 0
                ? `Hay ${plural(result.suggestions, "sugerencia nueva", "sugerencias nuevas")} para unir ofertas con tus marcas y modelos. Ninguna cuenta hasta que la confirmes.`
                : "No hay sugerencias nuevas para emparejar."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link href="/matching" className={cn(buttonVariants(), "w-fit")}>
                Emparejar ofertas
              </Link>
              <Link href="/offers" className={cn(buttonVariants({ variant: "outline" }), "w-fit")}>
                Ver las ofertas
              </Link>
            </div>
          </InfoCard>
        </div>
      )}
    </div>
  )
}
