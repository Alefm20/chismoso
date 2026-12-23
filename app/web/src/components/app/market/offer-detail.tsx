"use client"
// Una oferta por dentro: su precio vigente con la tasa usada, cómo cambió, con qué producto se
// ha relacionado y quién vende. Se abre encima de la lista, sin perder los filtros.
import { useState } from "react"
import Link from "next/link"
import { ArchiveIcon, ArchiveRestoreIcon, GitCompareIcon, LineChartIcon, PencilIcon, TagIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { AppliedRate } from "@/components/ds/data/applied-rate"
import { ConfidenceBadge } from "@/components/ds/market/confidence-badge"
import { PriceHistoryChart } from "@/components/ds/market/price-history-chart"
import { SourceLink } from "@/components/ds/market/source-link"
import { Can } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { OfferDetail } from "@/lib/api/market-types"
import { formatPrice } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"
import { cn } from "@/lib/utils"
import { archiveOffer, getOffer, readSeller, updateOffer } from "@/server-actions/market"
import { NoRate, PrivateData, UsdPrice, WARNING_BADGE } from "./market-parts"
import { appliedRate, CONFIDENCE_LEVEL, cubaDay, historyChart, MATCH_STATUS, priceText, priceUpdateText } from "./market-utils"
import { EditOfferDialog, OfferPriceDialog } from "./offer-dialog"

type Point = OfferDetail["history"][number]

function PointRate({ point }: { point: Point }) {
  if (point.currency === "USD") return "—"
  if (!point.rate || !point.rateDate) return <NoRate />
  return <AppliedRate {...appliedRate(point.currency, point.rate)} date={point.rateDate} today={point.date} />
}

function HistoryTable({ history }: { history: Point[] }) {
  return (
    <Table aria-label="Historial de precios">
      <TableHeader>
        <TableRow>
          <TableHead>Fecha</TableHead>
          <TableHead align="end">Precio</TableHead>
          <TableHead align="end">En USD</TableHead>
          <TableHead>Tasa usada</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...history].reverse().map((h, i) => (
          <TableRow key={i}>
            <TableCell>{formatDay(h.date)}</TableCell>
            <TableCell align="end" className="tabular-nums">
              {priceText(h.amount, h.currency)}
            </TableCell>
            <TableCell align="end" className="tabular-nums">
              {h.amountUsd ? formatPrice({ amount: h.amountUsd, currency: "USD" }) : "—"}
            </TableCell>
            <TableCell>
              <PointRate point={h} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function CurrentPrice({ offer }: { offer: OfferDetail }) {
  const seen = cubaDay(offer.lastSeenAt)
  const last = offer.history.at(-1)
  // Si el mismo precio se volvió a ver otro día, su equivalente es de una tasa más nueva que la del historial.
  const known = last?.rate && last.rateDate && last.amountUsd === offer.priceUsd ? { ...appliedRate(last.currency, last.rate), date: last.rateDate, today: last.date } : null
  return (
    <InfoCard
      title="Precio vigente"
      description="Lo que se pide, no lo que se vende."
      items={[
        { label: "Precio", value: <span className="text-lg font-semibold tabular-nums">{priceText(offer.price, offer.currency)}</span> },
        { label: "Visto el", value: formatDay(seen) },
        {
          label: "En USD",
          value:
            offer.price && offer.currency !== "USD" ? (
              offer.priceUsd && known ? (
                <span className="tabular-nums">{formatPrice({ amount: offer.priceUsd, currency: "USD" })}</span>
              ) : (
                <UsdPrice offer={offer} />
              )
            ) : undefined,
        },
        ...(offer.price && offer.priceUsd && offer.currency !== "USD" ? [{ label: "Tasa usada", value: known ? <AppliedRate {...known} /> : `La del ${formatDay(seen)} o, si ese día no había, la anterior.` }] : []),
      ]}
    >
      {offer.usdMissing && <p className="text-sm text-muted-foreground">No había tasa de mercado para ese día. Cuando la elijas o la cargues, pon otra vez el precio: los ya guardados no se recalculan solos.</p>}
    </InfoCard>
  )
}

type OfferActions = { onPrice: Parameters<typeof OfferPriceDialog>[0]["onSaved"]; onEdit: () => Promise<void> }

function Actions({ offer, onPrice, onEdit }: { offer: OfferDetail } & OfferActions) {
  const [recovering, setRecovering] = useState(false)

  async function recover() {
    setRecovering(true)
    try {
      unwrapAction(await updateOffer(offer.id, { archived: false }))
      toast.success("Oferta recuperada")
      await onEdit()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setRecovering(false)
    }
  }

  if (offer.archivedAt) {
    return (
      <Button variant="outline" disabled={recovering} onClick={() => void recover()}>
        <ArchiveRestoreIcon aria-hidden />
        {recovering ? "Recuperando…" : "Recuperar"}
      </Button>
    )
  }
  return (
    <>
      <OfferPriceDialog
        offer={offer}
        onSaved={onPrice}
        trigger={
          <Button>
            <TagIcon aria-hidden />
            Poner otro precio
          </Button>
        }
      />
      <EditOfferDialog
        offer={offer}
        onSaved={onEdit}
        trigger={
          <Button variant="outline">
            <PencilIcon aria-hidden />
            Editar
          </Button>
        }
      />
      <FormDialog
        title={`¿Archivar ${offer.title}?`}
        description="Dejará de salir en la lista y de contar al comparar, aunque se vuelva a leer. Su historial de precios se conserva. Para recuperarla, búscala entre las archivadas."
        submitLabel="Archivar"
        successMessage="Oferta archivada"
        destructive
        trigger={
          <Button variant="outline">
            <ArchiveIcon aria-hidden />
            Archivar
          </Button>
        }
        onSubmit={async () => {
          unwrapAction(await archiveOffer(offer.id))
          await onEdit()
        }}
      />
    </>
  )
}

function Content({ offer, notice, onPrice, onEdit }: { offer: OfferDetail; notice: string | null } & OfferActions) {
  const chart = historyChart(offer.history)
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <ConfidenceBadge level={CONFIDENCE_LEVEL[offer.confidence]} />
        <Badge variant="outline">{offer.condition ?? "Estado sin indicar"}</Badge>
        {offer.archivedAt && <Badge variant="outline">Archivada</Badge>}
        {!offer.available && (
          <Badge variant="outline" className={WARNING_BADGE}>
            Agotada o retirada
          </Badge>
        )}
        {offer.kind === "SOLICITUD" && <Badge variant="outline">Solicitud de compra: no es una oferta</Badge>}
      </div>
      <p className="text-sm">
        <SourceLink name={offer.channel.name} href={offer.url} date={cubaDay(offer.lastSeenAt)} />
      </p>
      <Can permission="ofertas.editar">
        <div className="flex flex-wrap gap-2">
          <Actions offer={offer} onPrice={onPrice} onEdit={onEdit} />
        </div>
      </Can>
      <p role="status" aria-label="Qué pasó con el precio" className="rounded-lg bg-muted p-3 text-sm font-medium empty:hidden">
        {notice}
      </p>
      <CurrentPrice offer={offer} />
      <InfoCard title="Cómo cambió" description={`Cada fila es un cambio de precio.${chart.omitted ? ` El precio cambió de moneda: la gráfica va en USD y deja fuera ${chart.omitted} sin tasa.` : ""}`}>
        {offer.history.length ? (
          <PriceHistoryChart points={chart.points} currency={chart.currency} label="Historial de precios" table={<HistoryTable history={offer.history} />} defaultTableOpen />
        ) : (
          <EmptyState icon={<LineChartIcon />} title="Todavía no tiene precio" description="La oferta se anotó sin importe." />
        )}
      </InfoCard>
      <InfoCard title="Marca y modelo" description={offer.matches.length ? "Con qué producto se ha relacionado. Solo cuentan al comparar las confirmadas." : "Todavía no se ha relacionado con ningún producto."}>
        {offer.matches.length > 0 && (
          <ul aria-label="Productos relacionados" className="flex flex-col divide-y text-sm">
            {offer.matches.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium">
                  {m.brand} {m.model}
                </span>
                <span className="text-muted-foreground">
                  {MATCH_STATUS[m.status] ?? m.status}
                  {m.method !== "MANUAL" && ` · parecido del ${Math.round(Number(m.confidence) * 100)} %`}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!offer.archivedAt && (
          <Can permission="ofertas.editar">
            <Link href={`/matching?offer=${offer.id}`} className={cn(buttonVariants({ variant: "outline" }), "w-fit")}>
              <GitCompareIcon aria-hidden />
              {offer.match ? "Cambiar la marca y modelo" : "Emparejar"}
            </Link>
          </Can>
        )}
      </InfoCard>
      <InfoCard
        title="Quién vende"
        items={[
          { label: "Competencia", value: offer.competitor?.name },
          { label: "Provincia", value: offer.province ?? undefined },
        ]}
      >
        {!offer.archivedAt && (offer.hasSellerName || offer.hasSellerPhone) && (
          <PrivateData label="Ver quién vende" load={() => readSeller(offer.id)}>
            {(s) => (
              <p>
                <span className="block font-medium">{s.sellerName ?? "Sin nombre"}</span>
                <span className="block tabular-nums">{s.phone ?? "Sin teléfono"}</span>
              </p>
            )}
          </PrivateData>
        )}
      </InfoCard>
      {offer.note && (
        <InfoCard title="Nota">
          <p className="text-sm whitespace-pre-wrap">{offer.note}</p>
        </InfoCard>
      )}
    </>
  )
}

function Loaded({ offerId, onChanged }: { offerId: string; onChanged?: () => Promise<void> }) {
  const query = useApiQuery(async () => unwrapAction(await getOffer(offerId)), [offerId])
  const [notice, setNotice] = useState<string | null>(null)
  const refresh = async () => void (await Promise.all([query.reload(), onChanged?.()]))
  return (
    <>
      <SheetHeader className="flex-row items-start justify-between gap-2 border-b">
        <SheetTitle className="min-w-0 text-lg wrap-break-word">{query.data?.title ?? "Oferta"}</SheetTitle>
        <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label="Cerrar" />}>
          <XIcon aria-hidden />
        </SheetClose>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 *:shrink-0">
        {query.error ? (
          <ErrorState title="No se pudo abrir la oferta" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
        ) : !query.data ? (
          <LoadingState rows={6} label="Cargando la oferta" />
        ) : (
          <Content
            offer={query.data}
            notice={notice}
            onPrice={async (saved, day) => {
              setNotice(priceUpdateText(saved, day))
              await refresh()
            }}
            onEdit={async () => {
              setNotice(null)
              await refresh()
            }}
          />
        )}
      </div>
    </>
  )
}

/** Panel con una oferta; null lo cierra. `onChanged`, para refrescar la lista de debajo. */
export function OfferSheet({ offerId, onClose, onChanged }: { offerId: string | null; onClose: () => void; onChanged?: () => Promise<void> }) {
  return (
    <Sheet open={offerId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent showCloseButton={false} className="gap-4 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {offerId && <Loaded key={offerId} offerId={offerId} onChanged={onChanged} />}
      </SheetContent>
    </Sheet>
  )
}
