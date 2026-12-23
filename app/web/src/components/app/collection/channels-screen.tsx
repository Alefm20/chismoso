"use client"
// Recogida de precios: las webs que se leen solas, cuándo toca la próxima y cómo fue la última.
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { RadarIcon } from "lucide-react"
import { CUBA } from "@/components/app/market/market-utils"
import { DEFAULT_PAGE_SIZE, ListScreen, type ListQuery } from "@/components/ds/screens/list-screen"
import { Button } from "@/components/ui/button"
import type { DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { useReloadWhile } from "@/hooks/use-reload-while"
import { unwrapAction } from "@/lib/api/api-errors"
import type { CollectionChannel } from "@/lib/api/collection-types"
import { formatZonedDateTime } from "@/lib/date"
import { listCollectionChannels } from "@/server-actions/collection"
import { AddCompetitorFlow } from "./add-competitor-flow"
import { ChannelHealth, channelStatus, isReadable, RunStatusBadge } from "./collection-labels"

const when = (iso: string | null) => (iso ? formatZonedDateTime(iso, CUBA) : "—")

/** Por qué no hay próxima lectura, si no la hay. */
export function nextRunText(c: CollectionChannel): string {
  // La hora ya pasó y todavía no se ha hecho: la API da «ahora».
  if (c.nextRunAt) return Date.parse(c.nextRunAt) <= Date.now() ? "En unos minutos" : when(c.nextRunAt)
  if (!isReadable(c)) return "Se anota a mano"
  if (c.status === "PAUSADO") return "En pausa"
  if (c.recipeVersion === null) return "Falta aprobar cómo se lee"
  return c.dailyHour === null ? "Sin hora diaria" : "Sin programar"
}

/** Pestaña de la ficha donde se ve y se aprueba la muestra. */
export const RECIPE_TAB = "recipe"

const COLUMNS: DataTableColumn<CollectionChannel>[] = [
  { id: "name", header: "Canal", size: 220, meta: { fixed: true, align: "start" }, cell: ({ row }) => <span className="font-medium">{row.original.name}</span> },
  { id: "health", header: "Salud", size: 160, meta: { align: "start" }, cell: ({ row: { original: c } }) => (isReadable(c) ? <ChannelHealth health={c.health} /> : "—") },
  { id: "status", header: "Estado", size: 200, meta: { align: "start" }, cell: ({ row }) => channelStatus(row.original) },
  { id: "next", header: "Próxima lectura", size: 200, meta: { align: "start" }, cell: ({ row }) => nextRunText(row.original) },
  {
    id: "last",
    header: "Última lectura",
    size: 260,
    meta: { align: "start" },
    cell: ({ row: { original: c } }) =>
      c.lastRun ? (
        <span className="flex flex-wrap items-center gap-2">
          {when(c.lastRun.endedAt ?? c.lastRun.startedAt)}
          <RunStatusBadge run={c.lastRun} />
        </span>
      ) : (
        "—"
      ),
  },
  { id: "items", header: "Productos leídos", size: 140, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.lastRun?.itemsExtracted ?? "—"}</span> },
  { id: "offers", header: "Ofertas guardadas", size: 140, meta: { align: "end", defaultVisible: false }, cell: ({ row }) => <span className="tabular-nums">{row.original.offerCount}</span> },
]

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

/** Son pocos y la API los da todos: se filtran y se paginan aquí. */
export function filterChannels(channels: readonly CollectionChannel[], { q, health, kind }: Record<string, string>): CollectionChannel[] {
  return channels.filter(
    (c) =>
      (!q?.trim() || plain(`${c.name} ${c.baseUrl ?? ""}`).includes(plain(q.trim()))) &&
      (!health || (isReadable(c) && (c.health ?? "NONE") === health)) &&
      (kind === "all" || (kind === "manual" ? !isReadable(c) : isReadable(c))),
  )
}

export function ChannelsScreen() {
  const router = useRouter()
  const [list, setList] = useState<ListQuery>({ filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const channels = useApiQuery(async () => unwrapAction(await listCollectionChannels()))
  useReloadWhile(!channels.error && Boolean(channels.data?.some((c) => c.lastRun?.status === "EN_CURSO")), channels.reload, 15_000)

  const data = useMemo(() => {
    if (!channels.data) return undefined
    const found = filterChannels(channels.data, list.filters)
    return { items: found.slice((list.page - 1) * list.pageSize, list.page * list.pageSize), total: found.length }
  }, [channels.data, list])
  const filtered = Boolean(list.filters.q.trim() || list.filters.health || list.filters.kind)

  return (
    <ListScreen<CollectionChannel>
      title="Recogida de precios"
      description="Las webs que se leen solas cada día. Las horas son de Cuba."
      actions={
        <AddCompetitorFlow
          onAdded={({ channel }) => router.push(`/collection/${channel.id}?tab=${RECIPE_TAB}`)}
          trigger={
            <Button>
              <RadarIcon aria-hidden />
              Agregar competencia con su web
            </Button>
          }
        />
      }
      columns={COLUMNS}
      tableId="recogida-canales"
      getRowId={(c) => c.id}
      rowLabel={(c) => c.name}
      onRowClick={(c) => router.push(`/collection/${c.id}`)}
      emptyMessage={filtered ? "No hay canales con esos filtros." : "Todavía no hay ninguna web que se lea sola. Los precios que se anotan a mano están en Ofertas."}
      itemLabel="canales"
      filters={{
        searchLabel: "Buscar canal",
        selects: [
          { id: "health", label: "Salud", allLabel: "Todas", options: [{ value: "OK", label: "Se lee bien" }, { value: "DEGRADADO", label: "Se lee con fallos" }, { value: "ROTO", label: "No se puede leer" }, { value: "NONE", label: "Sin comprobar" }] },
          { id: "kind", label: "Canales", allLabel: "Los que se leen solos", options: [{ value: "manual", label: "Anotados a mano" }, { value: "all", label: "Todos" }] },
        ],
      }}
      query={{ ...channels, data }}
      onQueryChange={setList}
    />
  )
}
