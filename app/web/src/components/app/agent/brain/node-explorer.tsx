"use client"

import { useEffect, useMemo, useState } from "react"
import { cn } from "cn"
import { FilterBar, type FilterValues, type SelectFilter } from "@/components/ds/data/filter-bar"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { DataPagination } from "@/components/ui/data-pagination"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import {
  KNOWLEDGE_LAYERS,
  KNOWLEDGE_STATUSES,
  type KnowledgeLayer,
  type KnowledgeNodeListItem,
  type KnowledgeNodeSummary,
  type KnowledgeStatus,
} from "@/lib/api/knowledge-types"
import { getKnowledgeNeighbors, listKnowledgeNodes } from "@/server-actions/knowledge"
import { groupTypes, LAYER_LABELS, nodeName, originName, STATUS_LABELS, TYPE_LABELS, typeLabel } from "./labels"
import { StatusBadge } from "./status-badge"

const PAGE_SIZE = 20
const SEARCH_DELAY_MS = 300
const NO_FILTERS: FilterValues = { q: "", type: "", status: "", layer: "", market: "", competitor: "" }

interface NodeExplorerProps {
  selectedId: string | null
  onSelect: (id: string) => void
  refreshKey: number
  /** Tipos que hay entre lo que ve la persona: solo se ofrecen esos. */
  types: string[]
}

type Row = KnowledgeNodeSummary & Partial<Pick<KnowledgeNodeListItem, "_count">>
type Result = { items: Row[]; total: number; page: number; truncated: boolean }

/** La página pedida; si se ha quedado sin datos (p. ej. al rechazar el último), la última que hay. */
async function listPage(values: FilterValues, page: number): Promise<Result> {
  const load = async (p: number) =>
    unwrapAction(
      await listKnowledgeNodes({
        q: values.q || undefined,
        type: values.type || undefined,
        status: (values.status || undefined) as KnowledgeStatus | undefined,
        layer: (values.layer || undefined) as KnowledgeLayer | undefined,
        limit: PAGE_SIZE,
        offset: (p - 1) * PAGE_SIZE,
      }),
    )
  const list = await load(page)
  const last = Math.max(1, Math.ceil(list.total / PAGE_SIZE))
  if (page <= last) return { ...list, page, truncated: false }
  return { ...(await load(last)), page: last, truncated: false }
}

/** Lo que se relaciona directamente con un mercado o una competencia. La API lo da entero: aquí se filtra y se pagina. */
async function relatedPage(centerId: string, values: FilterValues, page: number): Promise<Result> {
  const { nodes, truncated } = unwrapAction(await getKnowledgeNeighbors(centerId, 1, true))
  const q = values.q.toLowerCase()
  const found = nodes.filter(
    (n) =>
      n.id !== centerId &&
      (!q || nodeName(n).toLowerCase().includes(q)) &&
      (!values.type || n.type === values.type) &&
      (!values.status || n.status === values.status) &&
      (!values.layer || n.layer === values.layer),
  )
  const valid = Math.min(page, Math.max(1, Math.ceil(found.length / PAGE_SIZE)))
  return { items: found.slice((valid - 1) * PAGE_SIZE, valid * PAGE_SIZE), total: found.length, page: valid, truncated }
}

/** Mercados o competencias para filtrar; ninguno si no hay o no se pudieron cargar. */
function useCenters(type: "MARKET" | "COMPETITOR", present: boolean, refreshKey: number) {
  const query = useApiQuery(async () => (present ? unwrapAction(await listKnowledgeNodes({ type, limit: 200 })).items : []), [present, refreshKey])
  return useMemo(() => (query.data ?? []).map((n) => ({ value: n.id, label: n.label })), [query.data])
}

/** Buscador de la memoria: filtros y lista. */
export function NodeExplorer({ selectedId, onSelect, refreshKey, types }: NodeExplorerProps) {
  const [values, setValues] = useState(NO_FILTERS)
  const [applied, setApplied] = useState({ values: NO_FILTERS, page: 1 })
  const markets = useCenters("MARKET", types.includes("MARKET"), refreshKey)
  const competitors = useCenters("COMPETITOR", types.includes("COMPETITOR"), refreshKey)

  // Lo que se escribe espera un momento; los selectores, no.
  useEffect(() => {
    const next = { ...values, q: values.q.trim() }
    const typing = next.q !== applied.values.q && next.q !== ""
    const timer = setTimeout(
      () => setApplied((prev) => (JSON.stringify(prev.values) === JSON.stringify(next) ? prev : { values: next, page: 1 })),
      typing ? SEARCH_DELAY_MS : 0,
    )
    return () => clearTimeout(timer)
  }, [values, applied.values.q])

  const center = applied.values.market || applied.values.competitor
  const query = useApiQuery(
    () => (center ? relatedPage(center, applied.values, applied.page) : listPage(applied.values, applied.page)),
    [applied, refreshKey],
  )

  const selects: SelectFilter[] = [
    {
      id: "type",
      label: "Tipo",
      options: groupTypes(types.filter((t) => Object.hasOwn(TYPE_LABELS, t))).flatMap(({ group, types }) =>
        types.map((value) => ({ value, label: typeLabel(value), group })),
      ),
    },
    { id: "status", label: "Estado", options: KNOWLEDGE_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] })) },
    { id: "layer", label: "Apartado", options: KNOWLEDGE_LAYERS.map((value) => ({ value, label: LAYER_LABELS[value] })) },
    // Uno u otro: la lista es lo relacionado con el que se elija.
    ...(markets.length ? [{ id: "market", label: "Mercado", options: markets, clears: ["competitor"] }] : []),
    ...(competitors.length ? [{ id: "competitor", label: "Competencia", allLabel: "Todas", options: competitors, clears: ["market"] }] : []),
  ]
  const filtered = Object.values(applied.values).some(Boolean)

  return (
    <section aria-label="Buscar en la memoria" className="space-y-3">
      <FilterBar searchLabel="Buscar en la memoria" values={values} selects={selects} onChange={setValues} />

      {query.status === 403 ? (
        <NoPermission action={null} />
      ) : query.error ? (
        <ErrorState description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
      ) : !query.data ? (
        <LoadingState label="Cargando la memoria" rows={5} />
      ) : (
        <>
          {query.data.truncated && (
            <p role="status" className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
              Hay mucho relacionado: aquí salen solo los datos más cercanos.
            </p>
          )}
          {query.data.items.length === 0 ? (
            <EmptyState
              title={filtered ? "No hay nada con estos filtros" : "Todavía no hay nada que enseñarte"}
              description={filtered ? "Prueba con otras palabras o quita algún filtro." : undefined}
            />
          ) : (
            <ul className="space-y-1.5" aria-busy={query.loading}>
              {query.data.items.map((node) => (
                <li key={node.id}>
                  <NodeRow node={node} selected={node.id === selectedId} onSelect={onSelect} />
                </li>
              ))}
            </ul>
          )}
          {query.data.total > 0 && (
            <DataPagination
              page={query.data.page}
              pageSize={PAGE_SIZE}
              total={query.data.total}
              onPageChange={(page) => setApplied((prev) => ({ ...prev, page }))}
              itemLabel="datos"
              pending={query.loading}
              className="text-xs"
            />
          )}
        </>
      )}
    </section>
  )
}

function NodeRow({ node, selected, onSelect }: { node: Row; selected: boolean; onSelect: (id: string) => void }) {
  const relations = node._count && node._count.outgoing + node._count.incoming
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(node.id)}
      className={cn(
        "w-full rounded-lg border border-border p-2.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
        selected && "border-primary bg-muted",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium">{nodeName(node)}</span>
        <StatusBadge status={node.status} />
      </span>
      <span className="mt-0.5 block text-xs text-muted-foreground">
        {typeLabel(node.type)} · {originName(node.origin)}
        {relations !== undefined && ` · ${relations === 1 ? "1 relación" : `${relations} relaciones`}`}
      </span>
    </button>
  )
}
