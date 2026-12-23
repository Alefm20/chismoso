"use client"

import { useEffect, useState } from "react"
import { Search } from "lucide-react"
import { cn } from "cn"
import { DataPagination } from "@/components/ui/data-pagination"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  KNOWLEDGE_LAYERS,
  KNOWLEDGE_STATUSES,
  type KnowledgeLayer,
  type KnowledgeNodeList,
  type KnowledgeStatus,
} from "@/lib/api/knowledge-types"
import { listKnowledgeNodes } from "@/server-actions/knowledge"
import {
  KNOWLEDGE_TYPES,
  LAYER_LABELS,
  ORIGIN_LABELS,
  STATUS_LABELS,
  typeLabel,
} from "./labels"
import { StatusBadge } from "./status-badge"

const PAGE_SIZE = 20

interface NodeExplorerProps {
  selectedId: string | null
  onSelect: (id: string) => void
  refreshKey: number
}

const selectClass =
  "h-9 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"

export function NodeExplorer({ selectedId, onSelect, refreshKey }: NodeExplorerProps) {
  const [q, setQ] = useState("")
  const [debouncedQ, setDebouncedQ] = useState("")
  const [type, setType] = useState("")
  const [status, setStatus] = useState<KnowledgeStatus | "">("")
  const [layer, setLayer] = useState<KnowledgeLayer | "">("")
  const [offset, setOffset] = useState(0)
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; list: KnowledgeNodeList }
  >({ kind: "loading" })

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim())
      setOffset(0)
    }, 250)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- estado de carga al cambiar filtros
    setState({ kind: "loading" })
    listKnowledgeNodes({
      q: debouncedQ || undefined,
      type: type || undefined,
      status: status || undefined,
      layer: layer || undefined,
      limit: PAGE_SIZE,
      offset,
    }).then((result) => {
      if (cancelled) return
      setState(
        result.error !== null ? { kind: "error", message: result.error } : { kind: "ready", list: result.data },
      )
    })
    return () => {
      cancelled = true
    }
  }, [debouncedQ, type, status, layer, offset, refreshKey])

  const total = state.kind === "ready" ? state.list.total : 0

  return (
    <section aria-label="Explorador de nodos" className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
        <Input
          type="search"
          aria-label="Buscar en el cerebro"
          placeholder="Buscar por nombre o clave…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="pl-8"
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <select
          aria-label="Filtrar por tipo"
          className={selectClass}
          value={type}
          onChange={(e) => {
            setType(e.target.value)
            setOffset(0)
          }}
        >
          <option value="">Todos los tipos</option>
          {KNOWLEDGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {typeLabel(t)}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar por estado"
          className={selectClass}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as KnowledgeStatus | "")
            setOffset(0)
          }}
        >
          <option value="">Todos los estados</option>
          {KNOWLEDGE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar por capa"
          className={selectClass}
          value={layer}
          onChange={(e) => {
            setLayer(e.target.value as KnowledgeLayer | "")
            setOffset(0)
          }}
        >
          <option value="">Todas las capas</option>
          {KNOWLEDGE_LAYERS.map((l) => (
            <option key={l} value={l}>
              {LAYER_LABELS[l]}
            </option>
          ))}
        </select>
      </div>

      {state.kind === "loading" && (
        <div className="space-y-2" aria-busy="true" aria-label="Cargando nodos">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      )}
      {state.kind === "error" && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          No se pudieron cargar los nodos: {state.message}
        </p>
      )}
      {state.kind === "ready" && state.list.items.length === 0 && (
        <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          No hay nodos que coincidan con la búsqueda.
        </p>
      )}
      {state.kind === "ready" && state.list.items.length > 0 && (
        <ul className="space-y-1.5">
          {state.list.items.map((node) => {
            const relations = node._count.outgoing + node._count.incoming
            const selected = node.id === selectedId
            return (
              <li key={node.id}>
                <button
                  type="button"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect(node.id)}
                  className={cn(
                    "w-full rounded-lg border border-border p-2.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                    selected && "border-primary bg-muted",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-medium">{node.label}</span>
                    <StatusBadge status={node.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {typeLabel(node.type)} · {ORIGIN_LABELS[node.origin] ?? node.origin} ·{" "}
                    {relations === 1 ? "1 relación" : `${relations} relaciones`}
                  </p>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {state.kind === "ready" && total > 0 && (
        <DataPagination
          page={Math.floor(offset / PAGE_SIZE) + 1}
          pageSize={PAGE_SIZE}
          total={total}
          onPageChange={(page) => setOffset((page - 1) * PAGE_SIZE)}
          itemLabel="nodos"
          className="text-xs"
        />
      )}
    </section>
  )
}
