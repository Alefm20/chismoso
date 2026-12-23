"use client"
// Qué se oferta más: por categoría y por producto, con sus precios ofertados.
import { useMemo } from "react"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { MostOffered, StudyOverview } from "@/lib/api/study-types"
import { getMostOffered } from "@/server-actions/study"
import { unitText } from "@/components/app/market/market-utils"
import { NotEnough, OfferBars, OfferedNote, StudyQuery } from "./study-parts"
import { offersText, productName, seenText, sellersText, tooFewText, usd, type StudyFilter } from "./study-utils"

type Item = MostOffered["items"][number]
const LIMIT = 100
const BARS = 10

function categoryDetail(c: StudyOverview["categories"][number], minOffers: number) {
  if (!c.comparable) return `${c.market.name}. Se ofrece por unidades: no hay un precio que resuma productos distintos.`
  if (c.status !== "OK" || c.medianUnit === null) return `${c.market.name}. Precio por medida: ${tooFewText(c.measuredOffers, minOffers).toLowerCase()}.`
  return `${c.market.name}. Mediana ofertada: ${unitText(c.medianUnit, c.unit)}, con ${offersText(c.measuredOffers)}.`
}

export function CategoriesCard({ data }: { data: StudyOverview }) {
  if (data.categories.length === 0) return null
  const bars = data.categories.slice(0, BARS)
  return (
    <InfoCard title="Categorías con más ofertas" description="Cuántos anuncios hay de cada una y a qué precio por medida.">
      {data.offers < data.minOffers ? (
        <NotEnough>{tooFewText(data.offers, data.minOffers)}.</NotEnough>
      ) : (
        <OfferBars
          label="Categorías por número de ofertas"
          bars={bars.map((c) => ({ id: c.id, name: c.name, offers: c.offers, pct: (c.offers * 100) / data.offers, detail: categoryDetail(c, data.minOffers) }))}
        />
      )}
      <OfferedNote offers={data.offers} day={data.day} from={data.from} to={data.to}>
        {data.categories.length > bars.length && `Salen ${bars.length} de ${data.categories.length} categorías.`}
        {data.withoutCategory > 0 && ` ${offersText(data.withoutCategory)} sin categoría.`}
      </OfferedNote>
    </InfoCard>
  )
}

const figure = (item: Item, value: string | null) => (value === null ? <span className="text-muted-foreground">Datos insuficientes</span> : <span className="tabular-nums">{usd(value)}</span>)

export function MostOfferedPanel({ filter, onOpenProduct }: { filter: StudyFilter; onOpenProduct: (productId: string) => void }) {
  const query = useApiQuery(async () => unwrapAction(await getMostOffered({ ...filter, limit: LIMIT })), [filter.market, filter.category])
  const columns = useMemo<DataTableColumn<Item>[]>(
    () => [
      { id: "product", header: "Producto", size: 240, meta: { fixed: true, align: "start" }, cell: ({ row: { original: i } }) => <span className="font-medium whitespace-normal">{productName(i.product)}</span> },
      { id: "category", header: "Categoría", size: 160, meta: { align: "start" }, cell: ({ row }) => row.original.product.category.name },
      { id: "offers", header: "Ofertas", size: 100, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.offers}</span> },
      { id: "sellers", header: "Vendedores", size: 120, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.sellers}</span> },
      { id: "min", header: "Mínimo ofertado", size: 160, meta: { align: "end" }, cell: ({ row: { original: i } }) => figure(i, i.min) },
      { id: "median", header: "Mediana ofertada", size: 160, meta: { align: "end" }, cell: ({ row: { original: i } }) => figure(i, i.median) },
      { id: "max", header: "Máximo ofertado", size: 160, meta: { align: "end" }, cell: ({ row: { original: i } }) => figure(i, i.max) },
      { id: "unit", header: "Mediana por medida", size: 180, meta: { align: "end" }, cell: ({ row: { original: i } }) => <span className="tabular-nums">{unitText(i.medianUnit, i.unit) ?? "—"}</span> },
      { id: "seen", header: "Fechas", size: 260, meta: { align: "start" }, cell: ({ row }) => <span className="whitespace-normal">{seenText(row.original) ?? "—"}</span> },
    ],
    [],
  )
  return (
    <StudyQuery query={query} label="lo más ofertado">
      {(data) => {
        const note = (
          <OfferedNote offers={data.offers} day={data.day}>
            {data.withoutProduct > 0 && `${offersText(data.withoutProduct)} sin producto confirmado: cuentan en el total, pero no salen aquí.`}
          </OfferedNote>
        )
        if (data.items.length === 0 || data.offers < data.minOffers)
          return (
            <InfoCard title="Productos con más ofertas">
              <NotEnough>{data.offers < data.minOffers ? `${tooFewText(data.offers, data.minOffers)}.` : "Ninguna oferta tiene confirmado qué producto es. Confírmalo en Emparejamiento."}</NotEnough>
              {note}
            </InfoCard>
          )
        return (
          <>
            <InfoCard title="Productos con más ofertas" description="Cuántos anuncios hay de cada uno y qué parte son del total.">
              <OfferBars label="Productos por número de ofertas" bars={data.items.slice(0, BARS).map((i) => ({ id: i.product.id, name: productName(i.product), offers: i.offers, pct: i.pct, detail: `De ${sellersText(i.sellers)}` }))} />
              {note}
            </InfoCard>
            <section aria-label="Precios de los productos más ofertados" className="flex min-w-0 flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                Precios ofertados en USD. Con menos de {data.minOffers} ofertas no se da ninguna cifra. Pulsa un producto para compararlo con nuestro precio.
                {data.total > data.items.length && ` Salen los ${data.items.length} primeros de ${data.total}.`}
              </p>
              <DataTable<Item> tableId="estudio-mas-ofertado" columns={columns} data={data.items} getRowId={(i) => i.product.id} rowLabel={(i) => productName(i.product)} onRowClick={(i) => onOpenProduct(i.product.id)} />
            </section>
          </>
        )
      }}
    </StudyQuery>
  )
}
