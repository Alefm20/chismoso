"use client"
// Hacia dónde va el precio ofertado de cada producto: la mediana de cada día.
import { useMemo, useState } from "react"
import { MinusIcon, TrendingDownIcon, TrendingUpIcon } from "lucide-react"
import { SelectField } from "@/components/ds/forms/fields"
import { PriceHistoryChart } from "@/components/ds/market/price-history-chart"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Trends } from "@/lib/api/study-types"
import { formatDay } from "@/lib/fx/rates"
import { getStudyTrends } from "@/server-actions/study"
import { NotEnough, OfferedNote, StudyQuery } from "./study-parts"
import { changeOf, changeText, offersText, productName, tooFewText, trendPoints, usd, type Period, type StudyFilter } from "./study-utils"

type Item = Trends["items"][number]
const LIMIT = 50
/** Con un solo día no hay tendencia que dibujar. */
const MIN_DAYS = 2
const ICON = { SUBE: TrendingUpIcon, BAJA: TrendingDownIcon, ESTABLE: MinusIcon } as const

function ChangeCell({ item, period }: { item: Item; period: Period }) {
  const change = changeOf(item, period)
  const Icon = change.direction && ICON[change.direction]
  return (
    <span className="inline-flex items-start gap-1.5 whitespace-normal">
      {Icon && <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
      <span className="flex flex-col">
        <span className={change.status === "OK" ? undefined : "text-muted-foreground"}>{changeText(change)}</span>
        {change.status === "OK" && (
          <span className="text-xs text-muted-foreground">
            De {offersText(change.offers)} a {offersText(item.offers)}
          </span>
        )}
      </span>
    </span>
  )
}

function DaysTable({ days, name }: { days: Item["series"]; name: string }) {
  return (
    <Table aria-label={`Mediana ofertada de ${name} por día`} density="compact" stickyHeader containerClassName="max-h-72">
      <TableHeader>
        <TableRow>
          <TableHead>Día</TableHead>
          <TableHead align="end">Ofertas</TableHead>
          <TableHead align="end">Mediana ofertada</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...days].reverse().map((d) => (
          <TableRow key={d.day}>
            <TableCell>{formatDay(d.day)}</TableCell>
            <TableCell align="end" className="tabular-nums">
              {d.offers}
            </TableCell>
            <TableCell align="end" className="tabular-nums">
              {d.median === null ? "Datos insuficientes" : usd(d.median)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function TrendChart({ item, data, period }: { item: Item; data: Trends; period: Period }) {
  const name = productName(item.product)
  const { days, points } = trendPoints(item.series, data.day, period)
  const missing = days.length - points.length
  return (
    <>
      {points.length < MIN_DAYS ? (
        <NotEnough>
          {points.length === 0 ? "Ningún día" : "Solo un día"} de los últimos {period} tiene {data.minOffers} ofertas o más, así que no se puede dibujar cómo cambia el precio.
        </NotEnough>
      ) : (
        <PriceHistoryChart key={`${item.product.id}-${period}`} points={points} currency="USD" label={`Mediana ofertada de ${name}`} table={<DaysTable days={days} name={name} />} />
      )}
      <OfferedNote offers={item.offers} day={data.day} from={item.from} to={item.to} rates={item.rates}>
        {item.status !== "OK" && `Hoy no hay cifra. ${tooFewText(item.offers, data.minOffers)}.`}
        {points.length >= MIN_DAYS && missing > 0 && ` ${missing === 1 ? "1 día no tiene" : `${missing} días no tienen`} ofertas suficientes y no se ${missing === 1 ? "dibuja" : "dibujan"}.`}
      </OfferedNote>
    </>
  )
}

export function TrendsPanel({ filter, period }: { filter: StudyFilter; period: Period }) {
  const [picked, setPicked] = useState<string | null>(null)
  const query = useApiQuery(async () => unwrapAction(await getStudyTrends({ ...filter, limit: LIMIT })), [filter.market, filter.category])
  const columns = useMemo<DataTableColumn<Item>[]>(
    () => [
      { id: "product", header: "Producto", size: 240, meta: { fixed: true, align: "start" }, cell: ({ row }) => <span className="font-medium whitespace-normal">{productName(row.original.product)}</span> },
      { id: "median", header: "Mediana ofertada hoy", size: 180, meta: { align: "end" }, cell: ({ row: { original: i } }) => (i.median === null ? <span className="text-muted-foreground">Datos insuficientes</span> : <span className="tabular-nums">{usd(i.median)}</span>) },
      { id: "change", header: `Cambio en ${period} días`, size: 280, meta: { align: "start" }, cell: ({ row }) => <ChangeCell item={row.original} period={period} /> },
      { id: "offers", header: "Ofertas hoy", size: 120, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.offers}</span> },
      { id: "category", header: "Categoría", size: 160, meta: { align: "start" }, cell: ({ row }) => row.original.product.category.name },
    ],
    [period],
  )
  return (
    <StudyQuery query={query} label="las tendencias">
      {(data) => {
        const shown = data.items.find((i) => i.product.id === picked) ?? data.items.find((i) => trendPoints(i.series, data.day, period).points.length >= MIN_DAYS) ?? data.items[0]
        if (!shown) return <NotEnough>Ninguna oferta tiene confirmado qué producto es, así que no hay precios que seguir.</NotEnough>
        return (
          <>
            <InfoCard title="Cómo cambia el precio ofertado" description="La mediana de cada día, en USD: la mitad de las ofertas pide menos y la otra mitad, más.">
              <SelectField id="trend-product" label="Producto" options={data.items.map((i) => ({ value: i.product.id, label: productName(i.product) }))} value={shown.product.id} onValueChange={setPicked} className="sm:max-w-md" />
              <TrendChart item={shown} data={data} period={period} />
            </InfoCard>
            <section aria-label="Cambio de cada producto" className="flex min-w-0 flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                Un cambio de menos del {data.stablePct} % se considera estable. Pulsa un producto para verlo en la gráfica.
                {data.total > data.items.length && ` Salen los ${data.items.length} con más ofertas, de ${data.total}.`}
              </p>
              <DataTable<Item> tableId="estudio-tendencias" columns={columns} data={data.items} getRowId={(i) => i.product.id} rowLabel={(i) => productName(i.product)} onRowClick={(i) => setPicked(i.product.id)} />
            </section>
          </>
        )
      }}
    </StudyQuery>
  )
}
