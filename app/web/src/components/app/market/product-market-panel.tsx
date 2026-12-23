"use client"
// Lo que ofrecen los demás por una marca y modelo. Solo entran ofertas cuyo emparejamiento está
// confirmado, y se comparan con la medida de su tipo de producto (RULE-025).
import { useMemo, useState } from "react"
import Link from "next/link"
import { ChartLineIcon } from "lucide-react"
import { SelectField } from "@/components/ds/forms/fields"
import { ConfidenceBadge } from "@/components/ds/market/confidence-badge"
import { PriceHistoryChart } from "@/components/ds/market/price-history-chart"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { ProductMarketData } from "@/lib/api/market-types"
import { formatPrice } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"
import { getProductMarket } from "@/server-actions/market"
import { NoRate } from "./market-parts"
import { conditionKind, CONFIDENCE_LEVEL, EXCLUDED_LABEL, excludedReasons, plural, unitText } from "./market-utils"
import { OfferSheet } from "./offer-detail"

type Seller = ProductMarketData["sellers"][number]
type Row = Seller["offers"][number] & { sellerId: string | null; seller: string }
const usd = (amount: string) => formatPrice({ amount, currency: "USD" })
const andList = new Intl.ListFormat("es", { type: "conjunction" })

function Summary({ data: { current, product, truncated }, rows }: { data: ProductMarketData; rows: Row[] }) {
  const { can } = usePermissions()
  const { total, reasons } = excludedReasons(current.excluded)
  const kinds = new Set(rows.filter((r) => r.excluded === null).map((r) => conditionKind(r.condition)))
  const figures = [
    { label: "Mínimo", value: current.min, unit: current.minUnit },
    { label: "Mediana", value: current.median, unit: current.medianUnit },
    { label: "Máximo", value: current.max, unit: current.maxUnit },
  ]
  return (
    <InfoCard title="Lo que piden los demás" description="Precios ofrecidos, no ventas. En USD, con la tasa de mercado del día en que se vio cada uno.">
      {current.min && current.median && current.max ? (
        <>
          <dl className="grid gap-4 sm:grid-cols-3">
            {figures.map((f) => (
              <div key={f.label} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd className="text-xl font-semibold tabular-nums">{usd(f.value!)}</dd>
                {f.unit && <dd className="text-xs text-muted-foreground tabular-nums">{unitText(f.unit, product.comparableUnit)}</dd>}
              </div>
            ))}
          </dl>
          <p className="text-sm">
            De {plural(current.sellers, "vendedor", "vendedores")} y {plural(current.offers, "oferta", "ofertas")}
            {current.from && current.to && (current.from === current.to ? `, vistas el ${formatDay(current.from)}` : `, vistas entre el ${formatDay(current.from)} y el ${formatDay(current.to)}`)}. Cada vendedor cuenta una vez, con su último precio.
          </p>
          {kinds.has("used") && kinds.size > 1 && <p className="text-sm font-medium">Ojo: estas cifras mezclan ofertas nuevas y usadas. Mira el estado de cada una abajo.</p>}
        </>
      ) : (
        <p className="text-sm">Ninguna oferta sirve ahora para comparar, así que no hay mínimo, mediana ni máximo.</p>
      )}
      {total > 0 && (
        <p className="text-sm text-muted-foreground">
          {plural(total, "anuncio quedó fuera", "anuncios quedaron fuera")} de estas cifras: {andList.format(reasons)}.
          {current.excluded.withoutUsd > 0 && can("tasas.ver") && (
            <>
              {" "}
              <Link href="/rates/usage" className="underline underline-offset-4">
                Elegir la tasa
              </Link>
            </>
          )}
        </p>
      )}
      {truncated && <p className="text-sm text-muted-foreground">Hay más de 500 ofertas: solo se miran las 500 vistas más recientemente.</p>}
    </InfoCard>
  )
}

function Evolution({ rows }: { rows: Row[] }) {
  const drawable = rows.filter((r) => r.series.length > 0)
  const [picked, setPicked] = useState<string | null>(null)
  const shown = drawable.find((r) => r.id === picked) ?? drawable[0]
  if (!shown) return null
  return (
    <InfoCard title="Evolución" description="Cómo ha cambiado lo que pide cada uno, en USD.">
      <SelectField id="evolution-offer" label="Oferta" options={drawable.map((r) => ({ value: r.id, label: `${r.seller} · ${r.title}` }))} value={shown.id} onValueChange={setPicked} className="sm:max-w-md" />
      <PriceHistoryChart key={shown.id} points={shown.series.map((p) => ({ date: p.date, price: p.amountUsd }))} currency="USD" label={`Precio de ${shown.title}`} />
    </InfoCard>
  )
}

export function ProductMarketPanel({ masterId }: { masterId: string }) {
  const { can } = usePermissions()
  const linkSeller = can("competidores.ver")
  const [openId, setOpenId] = useState<string | null>(null)
  const query = useApiQuery(async () => unwrapAction(await getProductMarket(masterId)), [masterId])
  const { data } = query

  const rows = useMemo<Row[]>(() => (data?.sellers ?? []).flatMap((s) => s.offers.map((o) => ({ ...o, sellerId: s.competitorId, seller: s.name ?? "Vendedor sin ficha" }))), [data])
  const unit = data?.product.comparableUnit ?? ""
  const columns = useMemo<DataTableColumn<Row>[]>(
    () => [
      { id: "title", header: "Oferta", size: 240, meta: { fixed: true, align: "start" }, cell: ({ row }) => <span className="font-medium whitespace-normal">{row.original.title}</span> },
      {
        id: "seller",
        header: "Vendedor",
        size: 170,
        meta: { align: "start" },
        cell: ({ row: { original: r } }) =>
          r.sellerId && linkSeller ? (
            <Link href={`/competitors/${r.sellerId}`} className="underline underline-offset-4">
              {r.seller}
            </Link>
          ) : (
            r.seller
          ),
      },
      { id: "price", header: "Precio en USD", size: 150, meta: { align: "end" }, cell: ({ row: { original: r } }) => (r.priceUsd ? <span className="font-medium tabular-nums">{usd(r.priceUsd)}</span> : r.excluded === "SIN_USD" ? <NoRate /> : "Sin precio") },
      { id: "unit", header: `En ${unit || "su medida"}`, size: 150, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{unitText(row.original.unitUsd, unit) ?? "—"}</span> },
      { id: "date", header: "Visto el", size: 120, meta: { align: "start" }, cell: ({ row }) => formatDay(row.original.lastSeenOn) },
      { id: "condition", header: "Estado", size: 120, meta: { align: "start" }, cell: ({ row }) => row.original.condition ?? "Sin indicar" },
      { id: "confidence", header: "Confianza", size: 140, meta: { align: "start" }, cell: ({ row }) => <ConfidenceBadge level={CONFIDENCE_LEVEL[row.original.confidence]} /> },
      { id: "counts", header: "En las cifras", size: 200, meta: { align: "start" }, cell: ({ row: { original: r } }) => (r.excluded ? `No cuenta: ${EXCLUDED_LABEL[r.excluded].toLowerCase()}` : "Cuenta") },
      { id: "channel", header: "Canal", size: 150, meta: { align: "start", defaultVisible: false }, cell: ({ row }) => row.original.channel },
    ],
    [linkSeller, unit],
  )

  if (query.status === 403) return <NoPermission />
  if (query.error) return <ErrorState title="No se pudieron cargar los precios del mercado" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
  if (!data) return <LoadingState rows={5} label="Cargando los precios del mercado" />
  if (rows.length === 0) {
    const { requests } = data.current.excluded
    return (
      <EmptyState
        icon={<ChartLineIcon />}
        title="Todavía no hay precios del mercado"
        description={`Ninguna oferta está emparejada con ${data.product.brand} ${data.product.model}.${requests ? ` Sí hay ${plural(requests, "solicitud", "solicitudes")} de compra, que no cuentan.` : ""}`}
      />
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Summary data={data} rows={rows} />
      <DataTable<Row> tableId="producto-mercado" columns={columns} data={rows} getRowId={(r) => r.id} rowLabel={(r) => `${r.title}, ${r.seller}`} onRowClick={(r) => setOpenId(r.id)} />
      <Evolution rows={rows} />
      <OfferSheet offerId={openId} onClose={() => setOpenId(null)} onChanged={query.reload} />
    </div>
  )
}
