"use client"
// Ficha de un canal: cómo está, sus lecturas y cómo se lee. Desde aquí se lee ahora, se pausa y se
// cambia la hora; en «Cómo se lee» se ve la muestra y se aprueba.
import { useMemo, useState } from "react"
import Link from "next/link"
import { useParams, useSearchParams } from "next/navigation"
import { ArchiveIcon, ArchiveRestoreIcon, ClockIcon, PauseIcon, PlayIcon, RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"
import { CUBA } from "@/components/app/market/market-utils"
import { SelectField } from "@/components/ds/forms/fields"
import { SourceLink, webAddress } from "@/components/ds/market/source-link"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { BackLink, DetailScreen, InfoCard } from "@/components/ds/screens/detail-screen"
import { FormDialog, text } from "@/components/ds/screens/form-dialog"
import { DEFAULT_PAGE_SIZE } from "@/components/ds/screens/list-screen"
import { FilterBar, type FilterValues } from "@/components/ds/data/filter-bar"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Button } from "@/components/ui/button"
import { DataPagination, DataTable, type DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { useReloadWhile } from "@/hooks/use-reload-while"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { CollectionChannelDetail, Run, RunsQuery } from "@/lib/api/collection-types"
import { formatZonedDateTime } from "@/lib/date"
import { archiveCollectionChannel, getCollectionChannel, listRuns, requestRun, updateCollectionChannel } from "@/server-actions/collection"
import { nextRunText, RECIPE_TAB } from "./channels-screen"
import { CHANNEL_TYPE, ChannelHealth, channelStatus, healthHint, HOUR_OPTIONS, hourText, isReadable, RUN_STATUS_OPTIONS, RunStatusBadge } from "./collection-labels"
import { METHOD_LABEL } from "./recipe-reader"
import { RecipeVersions } from "./recipe-versions"
import { RecipeView } from "./recipe-view"
import { RunDialog, runOrigin } from "./run-detail"

const BACK = { href: "/collection", label: "Recogida de precios" }
const NO_HOUR = "none"
type Props = { channel: CollectionChannelDetail; onChange: () => Promise<void> }

const isRunning = (c: CollectionChannelDetail) => c.lastRun?.status === "EN_CURSO"
const isStarted = (c: CollectionChannelDetail) => c.status === "ACTIVO" || c.status === "CON_ERROR"

function Actions({ channel: c, onChange }: Props) {
  const [busy, setBusy] = useState(false)
  async function act(work: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      await onChange()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (c.archivedAt) {
    return (
      <Can permission="canales.gestionar">
        <Button variant="outline" disabled={busy} onClick={() => void act(async () => unwrapAction(await updateCollectionChannel(c.id, { archived: false })), "Canal recuperado")}>
          <ArchiveRestoreIcon aria-hidden />
          {busy ? "Recuperando…" : "Recuperar"}
        </Button>
      </Can>
    )
  }
  const archive = (
    <Can permission="canales.gestionar">
      <FormDialog
        title={`¿Archivar ${c.name}?`}
        description={`Dejará de salir en la lista${isReadable(c) ? " y de leerse; si se está leyendo ahora, la lectura se cancela" : ""}. Sus ofertas y sus precios se conservan. Para recuperarlo, búscalo entre los archivados.`}
        submitLabel="Archivar"
        successMessage="Canal archivado"
        destructive
        trigger={
          <Button variant="outline">
            <ArchiveIcon aria-hidden />
            Archivar
          </Button>
        }
        onSubmit={async () => {
          unwrapAction(await archiveCollectionChannel(c.id))
          await onChange()
        }}
      />
    </Can>
  )
  if (!isReadable(c)) return archive

  const hasRecipe = c.recipeVersion !== null
  return (
    <>
      <Can permission="canales.gestionar">
        <FormDialog
          title="Hora de la lectura diaria"
          description="Hora de Cuba. Si cambias a una hora de hoy que ya pasó y hoy no se ha leído, se lee enseguida."
          successMessage="Hora guardada"
          trigger={
            <Button variant="outline">
              <ClockIcon aria-hidden />
              Cambiar la hora
            </Button>
          }
          onSubmit={async (form) => {
            const hour = text(form, "dailyHour")
            unwrapAction(await updateCollectionChannel(c.id, { dailyHour: hour === NO_HOUR ? null : Number(hour) }))
            await onChange()
          }}
        >
          {(errors) => (
            <SelectField
              id="daily-hour"
              name="dailyHour"
              label="Se lee cada día a las"
              defaultValue={c.dailyHour === null ? NO_HOUR : String(c.dailyHour)}
              options={[{ value: NO_HOUR, label: "No leer sola" }, ...HOUR_OPTIONS]}
              error={errors.dailyHour}
            />
          )}
        </FormDialog>
        {isStarted(c) && (
          <FormDialog
            title={`¿Pausar ${c.name}?`}
            description="Dejará de leerse cada día y, si se está leyendo ahora, se detiene en unos segundos. Sus ofertas y sus precios se conservan."
            submitLabel="Pausar"
            successMessage="Canal en pausa"
            trigger={
              <Button variant="outline">
                <PauseIcon aria-hidden />
                Pausar
              </Button>
            }
            onSubmit={async () => {
              unwrapAction(await updateCollectionChannel(c.id, { status: "PAUSADO" }))
              await onChange()
            }}
          />
        )}
        {c.status === "PAUSADO" && hasRecipe && (
          <Button variant="outline" disabled={busy} onClick={() => void act(async () => unwrapAction(await updateCollectionChannel(c.id, { status: "ACTIVO" })), "El canal vuelve a leerse")}>
            <PlayIcon aria-hidden />
            Reanudar
          </Button>
        )}
      </Can>
      {archive}
      {isStarted(c) && hasRecipe && (
        <Can permission="ejecuciones.lanzar">
          <Button disabled={busy || isRunning(c)} onClick={() => void act(async () => unwrapAction(await requestRun(c.id)), "Lectura pedida: empezará en un minuto, más o menos")}>
            <RefreshCwIcon aria-hidden />
            {isRunning(c) ? "Ya se está leyendo" : "Leer ahora"}
          </Button>
        </Can>
      )}
    </>
  )
}

function Summary({ channel: c }: { channel: CollectionChannelDetail }) {
  const readable = isReadable(c)
  return (
    <InfoCard
      title="Cómo está"
      description={readable ? healthHint(c.health) : "Sus precios los anota una persona o se importan de un archivo: no hay una web que leer."}
      items={[
        ...(readable ? [{ label: "Salud", value: <ChannelHealth health={c.health} /> }] : []),
        { label: "Estado", value: c.archivedAt ? "Archivado: no se lee" : channelStatus(c) },
        { label: "Tipo", value: CHANNEL_TYPE[c.type] },
        { label: "Web", value: c.baseUrl ? <SourceLink name={webAddress(c.baseUrl)?.host ?? c.baseUrl} href={c.baseUrl} /> : undefined },
        ...(readable
          ? [
              { label: "Próxima lectura", value: nextRunText(c) },
              { label: "Hora diaria", value: c.dailyHour === null ? "No se lee sola" : `${hourText(c.dailyHour)}, hora de Cuba` },
              { label: "Última lectura con productos", value: c.lastSuccessAt ? formatZonedDateTime(c.lastSuccessAt, CUBA) : "Ninguna todavía" },
              { label: "De dónde se lee", value: c.method ? METHOD_LABEL[c.method] : undefined },
            ]
          : []),
        { label: "Ofertas guardadas", value: c.offerCount },
      ]}
    >
      {c.competitorId && (
        <Can permission="competidores.ver">
          <Link href={`/competitors/${c.competitorId}`} className="w-fit text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
            Ver la competencia
          </Link>
        </Can>
      )}
    </InfoCard>
  )
}

const RUN_COLUMNS: DataTableColumn<Run>[] = [
  { id: "started", header: "Empezó", size: 190, meta: { fixed: true, align: "start" }, cell: ({ row }) => formatZonedDateTime(row.original.startedAt, CUBA) },
  { id: "status", header: "Estado", size: 120, meta: { align: "start" }, cell: ({ row }) => <RunStatusBadge run={row.original} /> },
  { id: "items", header: "Productos", size: 110, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.itemsExtracted}</span> },
  { id: "prices", header: "Precios nuevos", size: 130, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.summary?.priceChanges ?? "—"}</span> },
  { id: "problem", header: "Qué falló", size: 320, meta: { align: "start" }, cell: ({ row }) => <span className="whitespace-normal">{row.original.errors[0]?.message ?? "—"}</span> },
  { id: "origin", header: "Origen", size: 230, meta: { align: "start", defaultVisible: false }, cell: ({ row }) => runOrigin(row.original) },
]

function Runs({ channel, onChange }: Props) {
  const [filters, setFilters] = useState<FilterValues>({ q: "", status: "" })
  const [page, setPage] = useState({ page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const [openId, setOpenId] = useState<string | null>(null)
  const query = { channel: channel.id, ...page, ...(filters.status && { status: filters.status as RunsQuery["status"] }) }
  // Al pedir, cancelar o terminar una lectura cambia la del canal: la lista se vuelve a pedir.
  const runs = useApiQuery(async () => unwrapAction(await listRuns(query)), [JSON.stringify(query), channel.lastRun?.id, channel.lastRun?.status, channel.lastRun?.queued])
  const selects = useMemo(() => [{ id: "status", label: "Estado", options: RUN_STATUS_OPTIONS }], [])

  if (runs.status === 403) return <NoPermission />
  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        values={filters}
        selects={selects}
        onChange={(next) => {
          setFilters(next)
          setPage({ ...page, page: 1 })
        }}
      />
      {runs.error ? (
        <ErrorState description={runs.error} onRetry={() => void runs.reload()} retrying={runs.loading} />
      ) : !runs.data ? (
        <LoadingState rows={5} label="Cargando las lecturas" />
      ) : (
        <>
          <DataTable<Run>
            tableId="recogida-lecturas"
            columns={RUN_COLUMNS}
            data={runs.data.items}
            getRowId={(r) => r.id}
            rowLabel={(r) => `Lectura del ${formatZonedDateTime(r.startedAt, CUBA)}`}
            onRowClick={(r) => setOpenId(r.id)}
            emptyMessage={filters.status ? "No hay lecturas en ese estado." : "Todavía no se ha leído nunca."}
          />
          <DataPagination
            {...page}
            total={runs.data.total}
            itemLabel="lecturas"
            onPageChange={(next) => setPage({ ...page, page: next })}
            onPageSizeChange={(pageSize) => setPage({ page: 1, pageSize })}
            pending={runs.loading}
          />
        </>
      )}
      <RunDialog run={runs.data?.items.find((r) => r.id === openId) ?? null} onClose={() => setOpenId(null)} onChange={onChange} />
    </div>
  )
}

function Recipe({ channel: c, onChange }: Props) {
  return (
    <div className="flex flex-col gap-6">
      <RecipeVersions channelId={c.id} onChanged={onChange} />
      {c.recipe && (
        <section aria-label="Cómo se lee ahora" className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Versión {c.recipe.version}
            {c.recipe.approvedAt && `, aprobada por una persona el ${formatZonedDateTime(c.recipe.approvedAt, CUBA)}`}.
          </p>
          <RecipeView json={c.recipe.json} dailyHour={c.dailyHour} />
        </section>
      )}
    </div>
  )
}

export function ChannelDetail() {
  const { channelId } = useParams<{ channelId: string }>()
  const tab = useSearchParams().get("tab")
  const { can } = usePermissions()
  const query = useApiQuery(async () => unwrapAction(await getCollectionChannel(channelId)), [channelId])
  const channel = query.data
  useReloadWhile(Boolean(channel && isRunning(channel)), query.reload)

  if (query.status === 403) return <NoPermission />
  // Con datos en pantalla, un fallo al refrescar no los borra.
  if (!channel || (query.error && channel.id !== channelId)) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink {...BACK} />
        {query.error ? <ErrorState title="No se pudo abrir el canal" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} /> : <LoadingState rows={5} label="Cargando el canal" />}
      </div>
    )
  }
  const readable = isReadable(channel)
  return (
    <DetailScreen
      backHref={BACK.href}
      backLabel={BACK.label}
      title={channel.name}
      actions={<Actions channel={channel} onChange={query.reload} />}
      defaultTab={tab}
      tabs={[
        { id: "summary", label: "Resumen", content: <Summary channel={channel} /> },
        ...(readable && can("ejecuciones.ver") ? [{ id: "runs", label: "Lecturas", content: <Runs channel={channel} onChange={query.reload} /> }] : []),
        ...(readable && !channel.archivedAt && can("estrategias.ver") ? [{ id: RECIPE_TAB, label: "Cómo se lee", content: <Recipe channel={channel} onChange={query.reload} /> }] : []),
      ]}
    />
  )
}
