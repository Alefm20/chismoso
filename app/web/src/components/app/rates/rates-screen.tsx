"use client"
// Tasas de cambio: la que se aplica hoy para cada fin y el historial, con alta, corrección e
// importación para quien tiene tasas.editar.
import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { TriangleAlertIcon } from "lucide-react"
import { DateRange, isValidRange } from "@/components/ds/forms/date-range"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { DEFAULT_PAGE_SIZE, ListScreen, type ListQuery } from "@/components/ds/screens/list-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Rate, RateSeries, RateUsageItem } from "@/lib/api/fx-types"
import { formatDay, formatRate, RATE_CURRENCIES, USAGE_LABEL } from "@/lib/fx/rates"
import { getRatesSetup, listRates } from "@/server-actions/rates"
import { EditRateDialog, NewRateDialog } from "./rate-dialogs"
import { RatesImportDialog } from "./rates-import-dialog"
import { UsageStatus, usageProblem } from "./usage-status"

const NO_SERIES: RateSeries[] = []
const NO_RANGE = { from: "", to: "" }
const andList = new Intl.ListFormat("es", { type: "conjunction" })

function TodayRates({ usage, series, today }: { usage: RateUsageItem[]; series: RateSeries[]; today: string }) {
  const { can } = usePermissions()
  const missing = usage.filter((u) => usageProblem(u, series) !== null)
  return (
    <Card size="sm">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>La tasa que se aplica hoy</CardTitle>
        <Link href="/rates/usage" className={buttonVariants({ variant: "outline", size: "sm" })}>
          {can("tasas.editar") ? "Elegir qué tasa se usa" : "Ver qué tasa se usa"}
        </Link>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {missing.length > 0 && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-500/15 p-3 text-sm">
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <span>
              <strong className="font-medium">Falta {missing.every((u) => !u.seriesKey) && "elegir "}la tasa de {andList.format(missing.map((u) => USAGE_LABEL[u.usage]))}.</strong> Hasta entonces, esos precios no se pueden pasar a USD.
            </span>
          </p>
        )}
        <dl className="grid gap-3 sm:grid-cols-3">
          {usage.map((u) => (
            <div key={u.usage} className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">
                {USAGE_LABEL[u.usage]}
                {u.seriesName && ` · ${u.seriesName}`}
              </dt>
              <dd>
                <UsageStatus item={u} series={series} today={today} />
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}

export function RatesScreen() {
  const canEdit = usePermissions().can("tasas.editar")
  const [list, setList] = useState<ListQuery>({ filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const [range, setRange] = useState(NO_RANGE)
  const { page, pageSize, filters } = list
  const dates = isValidRange(range) ? range : NO_RANGE

  const setup = useApiQuery(async () => unwrapAction(await getRatesSetup()))
  const rates = useApiQuery(
    async () =>
      unwrapAction(
        await listRates({
          page,
          pageSize,
          ...(filters.series && { series: filters.series }),
          ...(filters.from && { from: filters.from }),
          ...(dates.from && { desde: dates.from }),
          ...(dates.to && { hasta: dates.to }),
        }),
      ),
    [page, pageSize, filters.series, filters.from, dates.from, dates.to],
  )
  const { reload: reloadSetup } = setup
  const { reload: reloadRates } = rates
  const refresh = useCallback(async () => {
    await Promise.all([reloadRates(), reloadSetup()])
  }, [reloadRates, reloadSetup])

  const series = setup.data?.series ?? NO_SERIES
  const options = useMemo(() => series.map((s) => ({ value: s.key, label: s.name })), [series])

  const columns = useMemo(() => {
    const nameOf = (key: string) => series.find((s) => s.key === key)?.name ?? key
    const out: DataTableColumn<Rate>[] = [
      { id: "date", header: "Fecha", size: 130, meta: { fixed: true, align: "start" }, cell: ({ row }) => formatDay(row.original.date) },
      {
        id: "rate",
        header: "Tasa",
        size: 220,
        meta: { align: "start" },
        cell: ({ row: { original: r } }) => (
          <span className="font-medium tabular-nums">
            1 {r.from} = {formatRate(r.rate)} {r.to}
          </span>
        ),
      },
      { id: "series", header: "Serie", size: 240, meta: { align: "start" }, cell: ({ row }) => nameOf(row.original.seriesKey) },
    ]
    if (canEdit) {
      out.push({
        id: "actions",
        header: "Acciones",
        size: 130,
        meta: { align: "start" },
        cell: ({ row }) => <EditRateDialog rate={row.original} seriesName={nameOf(row.original.seriesKey)} onSaved={refresh} />,
      })
    }
    return out
  }, [series, canEdit, refresh])

  function changeRange(next: typeof range) {
    setRange(next)
    setList((l) => ({ ...l, page: 1 }))
  }

  const filtered = Boolean(filters.series || filters.from || dates.from || dates.to)
  return (
    <ListScreen<Rate>
      title="Tasas de cambio"
      description="Cuántos CUP vale cada moneda, por día. El cambio al revés lo calcula Chismoso."
      actions={
        <Can permission="tasas.editar">
          <RatesImportDialog series={options} defaultSeries={filters.series} onImported={refresh} />
          <NewRateDialog series={options} defaultSeries={filters.series} today={setup.data?.today} onSaved={refresh} />
        </Can>
      }
      columns={columns}
      tableId="tasas"
      getRowId={(r) => r.id}
      rowLabel={(r) => `${r.from}, ${formatDay(r.date)}`}
      emptyMessage={filtered ? "No hay tasas con esos filtros." : canEdit ? "Todavía no hay tasas. Añade una o importa un archivo." : "Todavía no hay tasas."}
      itemLabel="tasas"
      filters={{
        selects: [
          { id: "series", label: "Serie", allLabel: "Todas", options },
          { id: "from", label: "Moneda", allLabel: "Todas", options: RATE_CURRENCIES.map((c) => ({ value: c, label: c })) },
        ],
        more: <DateRange label="Fechas" value={range} onChange={changeRange} />,
        moreCount: range.from || range.to ? 1 : 0,
        onClear: () => changeRange(NO_RANGE),
      }}
      query={rates}
      page={page}
      onQueryChange={setList}
      aside={
        setup.status === 403 ? null : setup.error ? (
          <ErrorState title="No se pudo cargar la tasa que se aplica" description={setup.error} onRetry={() => void setup.reload()} retrying={setup.loading} />
        ) : setup.data ? (
          <TodayRates {...setup.data} />
        ) : (
          <LoadingState rows={2} label="Cargando la tasa que se aplica" />
        )
      }
    />
  )
}
