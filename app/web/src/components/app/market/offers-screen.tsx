"use client"
// Ofertas: lo que piden los demás, con su precio, su fecha, su equivalente en USD y cuánto fiarse.
import { useMemo, useState } from "react"
import Link from "next/link"
import { PlusIcon, UploadIcon } from "lucide-react"
import { DateRange, isValidRange } from "@/components/ds/forms/date-range"
import type { ProductOption } from "@/components/ds/forms/product-picker"
import { ConfidenceBadge } from "@/components/ds/market/confidence-badge"
import { SourceLink } from "@/components/ds/market/source-link"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { DEFAULT_PAGE_SIZE, ListScreen, type ListQuery } from "@/components/ds/screens/list-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import type { DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { oneOf, useUrlList } from "@/hooks/use-url-list"
import { useUrlState } from "@/hooks/use-url-state"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Channel, Offer, OffersQuery } from "@/lib/api/market-types"
import { formatDay } from "@/lib/fx/rates"
import { listChannels, listOffers } from "@/server-actions/market"
import { getCatalogSetup } from "@/server-actions/products"
import { UsdPrice, WARNING_BADGE } from "./market-parts"
import { CONFIDENCE_LEVEL, CONFIDENCE_OPTIONS, cubaDay, priceText } from "./market-utils"
import { OfferSheet } from "./offer-detail"
import { NewOfferDialog } from "./offer-dialog"

const NO_RANGE = { from: "", to: "" }
const NO_CHANNELS: Channel[] = []

function offerColumns(linkCompetitor: boolean, competitor: boolean): DataTableColumn<Offer>[] {
  const columns: DataTableColumn<Offer>[] = [
    {
      id: "title",
      header: "Oferta",
      size: 300,
      meta: { fixed: true, align: "start" },
      cell: ({ row: { original: o } }) => (
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span className="font-medium whitespace-normal">{o.title}</span>
          <SourceLink name={o.channel.name} href={o.url} />
          {!o.available && (
            <Badge variant="outline" className={WARNING_BADGE}>
              Agotada o retirada
            </Badge>
          )}
          {o.kind === "SOLICITUD" && <Badge variant="outline">Solicitud de compra</Badge>}
        </span>
      ),
    },
    {
      id: "price",
      header: "Precio",
      size: 150,
      meta: { align: "end" },
      cell: ({ row: { original: o } }) => (
        <span className="inline-flex flex-col tabular-nums">
          <span className="font-medium">{priceText(o.price, o.currency)}</span>
          <span className="text-xs text-muted-foreground">{formatDay(cubaDay(o.lastSeenAt))}</span>
        </span>
      ),
    },
    { id: "usd", header: "En USD", size: 180, meta: { align: "end" }, cell: ({ row }) => <UsdPrice offer={row.original} /> },
    { id: "condition", header: "Estado", size: 120, meta: { align: "start" }, cell: ({ row }) => row.original.condition ?? "Sin indicar" },
    { id: "confidence", header: "Confianza", size: 140, meta: { align: "start" }, cell: ({ row }) => <ConfidenceBadge level={CONFIDENCE_LEVEL[row.original.confidence]} /> },
    {
      id: "match",
      header: "Marca y modelo",
      size: 170,
      meta: { align: "start" },
      cell: ({ row: { original: o } }) => (o.match ? `${o.match.brand} ${o.match.model}` : <Badge variant="outline">Sin emparejar</Badge>),
    },
    { id: "province", header: "Provincia", size: 130, meta: { align: "start", defaultVisible: false }, cell: ({ row }) => row.original.province ?? "—" },
    { id: "note", header: "Nota", size: 220, meta: { align: "start", defaultVisible: false }, cell: ({ row }) => row.original.note ?? "—" },
  ]
  if (competitor) {
    columns.splice(3, 0, {
      id: "competitor",
      header: "Competencia",
      size: 170,
      meta: { align: "start" },
      cell: ({ row: { original: o } }) =>
        !o.competitor ? (
          "—"
        ) : linkCompetitor ? (
          <Link href={`/competitors/${o.competitor.id}`} className="underline underline-offset-4">
            {o.competitor.name}
          </Link>
        ) : (
          o.competitor.name
        ),
    })
  }
  return columns
}

/** Cambió el precio, no solo se volvió a ver: lo mismo que cuenta el Resumen. */
const CHANGED_OPTIONS = [
  { value: "7", label: "En los últimos 7 días" },
  { value: "30", label: "En los últimos 30 días" },
]
type OfferListState = { query: ListQuery; onQueryChange: (next: ListQuery) => void }

function OfferList({ list, values, competitor, canAdd = true, openId, onOpen }: { list: OfferListState; /** Los filtros que van en la dirección. */ values?: Record<string, string>; competitor?: ProductOption; /** A una competencia archivada no se le anotan ofertas. */ canAdd?: boolean; openId: string | null; onOpen: (id: string | null) => void }) {
  const { can } = usePermissions()
  const [seeChannels, seeCatalog, seeCompetitors] = [can("canales.ver"), can("catalogo.ver"), can("competidores.ver")]
  const [range, setRange] = useState(NO_RANGE)
  const { page, pageSize, filters } = list.query
  const dates = isValidRange(range) ? range : NO_RANGE

  const channels = useApiQuery(async () => (seeChannels ? unwrapAction(await listChannels()) : NO_CHANNELS), [seeChannels])
  const markets = useApiQuery(async () => (seeCatalog ? unwrapAction(await getCatalogSetup()).markets : []), [seeCatalog])
  const query = {
    page,
    pageSize,
    ...(competitor && { competitor: competitor.id }),
    ...(filters.q.trim() && { q: filters.q.trim() }),
    ...(filters.confidence && { confidence: filters.confidence }),
    ...(filters.channel && { channel: filters.channel }),
    ...(filters.market && { market: filters.market }),
    ...(filters.available && { available: filters.available }),
    ...(filters.kind && { kind: filters.kind }),
    ...(filters.changed && { changedDays: Number(filters.changed) }),
    ...(filters.archived && { archived: filters.archived }),
    ...(dates.from && { from: dates.from }),
    ...(dates.to && { to: dates.to }),
  } as OffersQuery
  const offers = useApiQuery(async () => unwrapAction(await listOffers(query)), [JSON.stringify(query)])
  const columns = useMemo(() => offerColumns(seeCompetitors, !competitor), [seeCompetitors, competitor])

  function changeRange(next: typeof range) {
    setRange(next)
    list.onQueryChange({ ...list.query, page: 1 })
  }
  const refresh = async () => void (await Promise.all([offers.reload(), channels.reload()]))
  const filtered = Boolean(filters.q.trim() || filters.confidence || filters.channel || filters.market || filters.available || filters.kind || filters.changed || filters.archived || dates.from || dates.to)
  const canEdit = canAdd && can("ofertas.editar")

  return (
    <>
      <ListScreen<Offer>
        title={competitor ? undefined : "Ofertas"}
        description="Lo que piden los demás y cuándo se vio. Son precios ofrecidos, no ventas."
        actions={
          canEdit && (
            <>
              {!competitor && (
                <Link href="/offers/import" className={buttonVariants({ variant: "outline" })}>
                  <UploadIcon aria-hidden />
                  Importar precios
                </Link>
              )}
              <NewOfferDialog
                channels={channels.data ?? NO_CHANNELS}
                competitor={competitor}
                onSaved={refresh}
                trigger={
                  <Button disabled={!channels.data}>
                    <PlusIcon aria-hidden />
                    Nueva oferta
                  </Button>
                }
              />
            </>
          )
        }
        columns={columns}
        tableId={competitor ? "competencia-ofertas" : "ofertas"}
        getRowId={(o) => o.id}
        rowLabel={(o) => o.title}
        onRowClick={(o) => onOpen(o.id)}
        emptyMessage={filtered ? "No hay ofertas con esos filtros." : canEdit ? "Todavía no hay ofertas. Anota la primera con «Nueva oferta» o importa un Excel de precios." : "Todavía no hay ofertas."}
        itemLabel="ofertas"
        filters={{
          searchLabel: competitor ? "Buscar producto o marca" : "Buscar producto, marca o tienda",
          selects: [
            { id: "confidence", label: "Confianza", allLabel: "Todas", options: CONFIDENCE_OPTIONS },
            ...(seeChannels ? [{ id: "channel", label: "Canal", options: (channels.data ?? NO_CHANNELS).map((c) => ({ value: c.id, label: c.name })) }] : []),
            ...(seeCatalog ? [{ id: "market", label: "Tipo", options: (markets.data ?? []).map((m) => ({ value: m.key, label: m.name })) }] : []),
            { id: "available", label: "Disponibles", allLabel: "Todas", options: [{ value: "true", label: "Sí" }, { value: "false", label: "No" }] },
            { id: "kind", label: "Qué es", allLabel: "Todo", options: [{ value: "OFERTA", label: "Ofertas" }, { value: "SOLICITUD", label: "Solicitudes de compra" }] },
            { id: "changed", label: "Cambió de precio", allLabel: "Da igual", options: CHANGED_OPTIONS },
            { id: "archived", label: "Ver", allLabel: "En uso", options: [{ value: "true", label: "Archivadas" }] },
          ],
          more: <DateRange label="Visto entre" value={range} onChange={changeRange} />,
          moreCount: range.from || range.to ? 1 : 0,
          onClear: () => changeRange(NO_RANGE),
        }}
        query={offers}
        page={page}
        values={values}
        onQueryChange={list.onQueryChange}
        aside={channels.error ? <ErrorState title="No se pudieron cargar los canales" description={channels.error} onRetry={() => void channels.reload()} retrying={channels.loading} /> : undefined}
      />
      <OfferSheet offerId={openId} onClose={() => onOpen(null)} onChanged={refresh} />
    </>
  )
}

const text = { default: "", parse: (raw: string) => raw || undefined }
const uuid = { default: "", parse: (raw: string) => (/^[0-9a-f-]{36}$/i.test(raw) ? raw : undefined) }
const URL_FIELDS = {
  offer: text,
  confidence: oneOf(...CONFIDENCE_OPTIONS.map((o) => o.value)),
  channel: uuid,
  market: text,
  available: oneOf("true", "false"),
  kind: oneOf("OFERTA", "SOLICITUD"),
  changed: oneOf(...CHANGED_OPTIONS.map((o) => o.value)),
  archived: oneOf("true"),
}
type UrlFields = { [K in keyof typeof URL_FIELDS]: string }

/** /offers. Los filtros y la oferta abierta van en la dirección (`?changed=7`, `?offer=<id>`): se pueden enlazar. */
export function OffersScreen() {
  const [{ offer, ...values }, setUrl] = useUrlState<UrlFields>(URL_FIELDS)
  const list = useUrlList(values, setUrl)
  return <OfferList list={list} values={values} openId={offer || null} onOpen={(id) => setUrl({ offer: id ?? "" })} />
}

/** Las ofertas de una competencia, dentro de su ficha. */
export function CompetitorOffers({ id, name, archived }: { id: string; name: string; archived: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [query, onQueryChange] = useState<ListQuery>({ filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const competitor = useMemo(() => ({ id, name }), [id, name])
  return <OfferList list={{ query, onQueryChange }} competitor={competitor} canAdd={!archived} openId={openId} onOpen={setOpenId} />
}
