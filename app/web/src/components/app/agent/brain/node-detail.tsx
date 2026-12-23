"use client"

import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { ExternalLink, Info } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import type { KnowledgeNodeDetail, KnowledgeNodeSummary } from "@/lib/api/knowledge-types"
import { getKnowledgeNode } from "@/server-actions/knowledge"
import {
  ACTOR_LABELS,
  AUDIT_ACTION_LABELS,
  LAYER_LABELS,
  ORIGIN_EXPLANATIONS,
  ORIGIN_LABELS,
  formatDateTime,
  refEntityHref,
  relationLabel,
  typeLabel,
} from "./labels"
import { CurationActions } from "./curation-actions"
import { StatusBadge } from "./status-badge"

export interface NodeDetailProps {
  nodeId: string | null
  onNavigate: (id: string) => void
  refreshKey: number
  onChanged: () => void
}

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; node: KnowledgeNodeDetail }

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  )
}

function formatScalar(v: unknown): string {
  if (v === null || v === undefined) return "—"
  if (typeof v === "boolean") return v ? "Sí" : "No"
  return String(v)
}

function isScalar(v: unknown) {
  return v === null || ["string", "number", "boolean"].includes(typeof v)
}

export function ValueView({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <p className="text-sm text-muted-foreground">Sin valor.</p>
  }
  if (isScalar(value)) return <p className="text-sm">{formatScalar(value)}</p>
  if (typeof value === "object" && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return <p className="text-sm text-muted-foreground">Sin valor.</p>
    return (
      <dl className="grid grid-cols-[minmax(0,auto)_1fr] gap-x-3 gap-y-1 text-sm">
        {entries.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">
              {isScalar(v) ? (
                formatScalar(v)
              ) : Array.isArray(v) && v.every(isScalar) ? (
                v.map(formatScalar).join(", ")
              ) : (
                <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">
                  {JSON.stringify(v, null, 2)}
                </pre>
              )}
            </dd>
          </div>
        ))}
      </dl>
    )
  }
  return (
    <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">{JSON.stringify(value, null, 2)}</pre>
  )
}

function groupByRelation<T extends { relation: string }>(edges: T[]) {
  const groups = new Map<string, T[]>()
  for (const e of edges) groups.set(e.relation, [...(groups.get(e.relation) ?? []), e])
  return [...groups.entries()]
}

function RelationList({
  edges,
  direction,
  onNavigate,
}: {
  edges: { id: string; relation: string; node: KnowledgeNodeSummary }[]
  direction: "out" | "in"
  onNavigate: (id: string) => void
}) {
  if (edges.length === 0) return <p className="text-sm text-muted-foreground">Ninguna.</p>
  return (
    <div className="space-y-2">
      {groupByRelation(edges).map(([relation, group]) => (
        <div key={relation}>
          <p className="text-xs text-muted-foreground">
            {direction === "out" ? relationLabel(relation) : `← ${relationLabel(relation)}`}
          </p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {group.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => onNavigate(e.node.id)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="font-medium">{e.node.label}</span>
                  <span className="text-muted-foreground">{typeLabel(e.node.type)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

export function NodeDetail({ nodeId, onNavigate, refreshKey, onChanged }: NodeDetailProps) {
  const [state, setState] = useState<LoadState>({ kind: "loading" })

  useEffect(() => {
    if (!nodeId) return
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- estado de carga al cambiar de nodo
    setState({ kind: "loading" })
    getKnowledgeNode(nodeId).then((result) => {
      if (cancelled) return
      setState(
        result.error !== null ? { kind: "error", message: result.error } : { kind: "ready", node: result.data },
      )
    })
    return () => {
      cancelled = true
    }
  }, [nodeId, refreshKey])

  if (!nodeId) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Selecciona un nodo de la lista para ver su ficha.
      </p>
    )
  }
  if (state.kind === "loading") {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Cargando ficha">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  if (state.kind === "error") {
    return (
      <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
        No se pudo cargar el nodo: {state.message}
      </p>
    )
  }

  const node = state.node
  const href = refEntityHref(node.refEntityType, node.label)
  const proposed = node.status === "INFERRED" || node.status === "PENDING"

  return (
    <article aria-labelledby="brain-node-title" className="space-y-4">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="brain-node-title" className="text-lg font-semibold">
            {node.label}
          </h3>
          <StatusBadge status={node.status} />
        </div>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <div>
            <dt className="inline">Tipo: </dt>
            <dd className="inline text-foreground">{typeLabel(node.type)}</dd>
          </div>
          <div>
            <dt className="inline">Capa: </dt>
            <dd className="inline text-foreground">{LAYER_LABELS[node.layer]}</dd>
          </div>
          <div>
            <dt className="inline">Origen: </dt>
            <dd className="inline text-foreground">{ORIGIN_LABELS[node.origin] ?? node.origin}</dd>
          </div>
          {node.confidence !== null && node.confidence !== undefined && (
            <div>
              <dt className="inline">Confianza: </dt>
              <dd className="inline text-foreground">{Math.round(node.confidence * 100)} %</dd>
            </div>
          )}
        </dl>
        {proposed && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Esto lo propuso el sistema o el agente y no se usa como hecho hasta que lo confirmes.
          </p>
        )}
        <CurationActions key={`${node.id}:${node.status}`} node={node} onChanged={onChanged} />
      </header>

      <Section title="Valor">
        <ValueView value={node.value} />
      </Section>

      <Section title="Vigencia y curado">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Válido desde</dt>
          <dd>{formatDateTime(node.validFrom)}</dd>
          <dt className="text-muted-foreground">Válido hasta</dt>
          <dd>{node.validTo ? formatDateTime(node.validTo) : "Vigente"}</dd>
          <dt className="text-muted-foreground">Curado</dt>
          <dd>{node.curatedAt ? formatDateTime(node.curatedAt) : "Sin revisar por ti"}</dd>
        </dl>
      </Section>

      {node.refEntityType && (
        <Section title="Entidad de referencia">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span>{node.refEntityType}</span>
            {href && (
              <Link
                href={href}
                className="inline-flex items-center gap-1 text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Ver en la aplicación <ExternalLink className="size-3" aria-hidden />
              </Link>
            )}
          </p>
        </Section>
      )}

      <Section title="Relaciones salientes">
        <RelationList
          direction="out"
          onNavigate={onNavigate}
          edges={node.outgoing.map((e) => ({ id: e.id, relation: e.relation, node: e.to }))}
        />
      </Section>
      <Section title="Relaciones entrantes">
        <RelationList
          direction="in"
          onNavigate={onNavigate}
          edges={node.incoming.map((e) => ({ id: e.id, relation: e.relation, node: e.from }))}
        />
      </Section>

      <Section title="Historial">
        {node.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin cambios registrados.</p>
        ) : (
          <ol className="space-y-2">
            {node.history.map((h) => (
              <li key={h.id} className="rounded-md border border-border p-2 text-xs">
                <p>
                  <span className="font-medium">{AUDIT_ACTION_LABELS[h.action] ?? h.action}</span>{" "}
                  <span className="text-muted-foreground">
                    por {ACTOR_LABELS[h.actorType] ?? h.actorType} · {formatDateTime(h.occurredAt)}
                  </span>
                </p>
                {(h.before != null || h.after != null) && (
                  <div className="mt-1 grid gap-2 sm:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground">Antes</p>
                      <ValueView value={h.before} />
                    </div>
                    <div>
                      <p className="text-muted-foreground">Después</p>
                      <ValueView value={h.after} />
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="¿Por qué lo sé?">
        <p className="text-sm">{ORIGIN_EXPLANATIONS[node.origin] ?? node.origin}</p>
        {node.sourceEvents.length === 0 ? (
          <p className="text-xs text-muted-foreground">No hay eventos de origen registrados.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {node.sourceEvents.map((ev) => (
              <li key={ev.id} className="flex flex-wrap gap-x-2">
                <code className="font-mono">{ev.type}</code>
                <span className="text-muted-foreground">{formatDateTime(ev.occurredAt)}</span>
                {ev.error && <span className="text-destructive">Error: {ev.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </article>
  )
}
