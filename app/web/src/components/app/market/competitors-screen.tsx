"use client"
// Competencias: quién ofrece lo mismo que nosotros, dónde y cómo va la lectura de su web.
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { PlusIcon, RadarIcon } from "lucide-react"
import { AddCompetitorFlow } from "@/components/app/collection/add-competitor-flow"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { DEFAULT_PAGE_SIZE, ListScreen, type ListQuery } from "@/components/ds/screens/list-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { DataTableColumn } from "@/components/ui/data-table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Competitor } from "@/lib/api/market-types"
import { formatDay } from "@/lib/fx/rates"
import { competitorOptions, listCompetitors } from "@/server-actions/market"
import { CompetitorDialog } from "./competitor-dialog"
import { WARNING_BADGE } from "./market-parts"
import { cubaDay, HEALTH_LABEL } from "./market-utils"

/** Pestaña de la ficha donde se ve y se aprueba la muestra. */
export const READING_TAB = "reading"

/** Cómo va la lectura automática; null es que todavía no se lee sola. */
export function HealthBadge({ health }: { health: Competitor["health"] }) {
  if (!health) return <Badge variant="outline">No se lee sola</Badge>
  return (
    <Badge variant={health === "ROTO" ? "destructive" : "outline"} className={health === "DEGRADADO" ? WARNING_BADGE : undefined}>
      {HEALTH_LABEL[health]}
    </Badge>
  )
}

const list = (items: string[]) => <span className="whitespace-normal">{items.join(", ") || "—"}</span>
const toOptions = (values: string[] = []) => values.map((v) => ({ value: v, label: v }))

export function CompetitorsScreen() {
  const router = useRouter()
  const canEdit = usePermissions().can("competidores.editar")
  const [{ filters, page, pageSize }, setList] = useState<ListQuery>({ filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const archived = filters.archived === "true"
  const query = {
    page,
    pageSize,
    ...(filters.q.trim() && { q: filters.q.trim() }),
    ...(filters.province && { province: filters.province }),
    ...(filters.channel && { channel: filters.channel }),
    ...(filters.brand && { brand: filters.brand }),
    ...(archived && { archived: "true" as const }),
  }
  const competitors = useApiQuery(async () => unwrapAction(await listCompetitors(query)), [JSON.stringify(query)])
  const options = useApiQuery(async () => unwrapAction(await competitorOptions()))

  const columns = useMemo<DataTableColumn<Competitor>[]>(
    () => [
      { id: "name", header: "Competencia", size: 220, meta: { fixed: true, align: "start" }, cell: ({ row }) => <span className="font-medium whitespace-normal">{row.original.name}</span> },
      { id: "province", header: "Provincia", size: 140, meta: { align: "start" }, cell: ({ row }) => row.original.province ?? "—" },
      { id: "channels", header: "Dónde vende", size: 200, meta: { align: "start" }, cell: ({ row }) => list(row.original.channels) },
      { id: "brands", header: "Marcas", size: 180, meta: { align: "start" }, cell: ({ row }) => list(row.original.brands) },
      { id: "offers", header: "Ofertas", size: 100, meta: { align: "end" }, cell: ({ row }) => <span className="tabular-nums">{row.original.offerCount}</span> },
      { id: "health", header: "Lectura de su web", size: 170, meta: { align: "start" }, cell: ({ row }) => <HealthBadge health={row.original.health} /> },
      { id: "read", header: "Última lectura", size: 140, meta: { align: "start", defaultVisible: false }, cell: ({ row }) => (row.original.lastReadAt ? formatDay(cubaDay(row.original.lastReadAt)) : "—") },
      { id: "contacts", header: "Contactos", size: 110, meta: { align: "end", defaultVisible: false }, cell: ({ row }) => <span className="tabular-nums">{row.original.contactCount}</span> },
    ],
    [],
  )

  const filtered = Boolean(filters.q.trim() || filters.province || filters.channel || filters.brand)
  const open = (c: Competitor) => router.push(`/competitors/${c.id}`)
  return (
    <ListScreen<Competitor>
      title="Competencias"
      description="Quién ofrece lo mismo que tú, dónde y en qué condiciones."
      actions={
        <Can permission="competidores.editar">
          <CompetitorDialog
            onSaved={open}
            trigger={
              <Button variant="outline">
                <PlusIcon aria-hidden />
                Nueva competencia
              </Button>
            }
          />
          <AddCompetitorFlow
            onAdded={({ competitorId }) => router.push(`/competitors/${competitorId}?tab=${READING_TAB}`)}
            trigger={
              <Button>
                <RadarIcon aria-hidden />
                Agregar con su web
              </Button>
            }
          />
        </Can>
      }
      columns={columns}
      tableId="competencias"
      getRowId={(c) => c.id}
      rowLabel={(c) => c.name}
      onRowClick={open}
      emptyMessage={filtered ? "No hay competencias con esos filtros." : archived ? "No hay competencias archivadas." : canEdit ? "Todavía no hay competencias. Crea la primera." : "Todavía no hay competencias."}
      itemLabel="competencias"
      filters={{
        searchLabel: "Buscar competencia",
        selects: [
          { id: "province", label: "Provincia", allLabel: "Todas", options: toOptions(options.data?.provinces) },
          { id: "channel", label: "Dónde vende", options: toOptions(options.data?.channels) },
          { id: "brand", label: "Marca", allLabel: "Todas", options: toOptions(options.data?.brands) },
          { id: "archived", label: "Ver", allLabel: "En uso", options: [{ value: "true", label: "Archivadas" }] },
        ],
      }}
      query={competitors}
      onQueryChange={setList}
      aside={options.error && options.status !== 403 ? <ErrorState title="No se pudieron cargar los filtros" description={options.error} onRetry={() => void options.reload()} retrying={options.loading} /> : undefined}
    />
  )
}
