"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, Info } from "lucide-react"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { Button, buttonVariants } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { KnowledgeNodeDetail, KnowledgeNodeSummary } from "@/lib/api/knowledge-types"
import { actorName } from "@/lib/format/actor"
import { useSession } from "@/lib/session/session-provider"
import { getKnowledgeNode } from "@/server-actions/knowledge"
import {
  formatDateTime,
  historyLabel,
  layerLabel,
  nodeName,
  originExplanation,
  originName,
  relationLabel,
  sourceEventLabel,
  typeLabel,
} from "./labels"
import { CurationActions } from "./curation-actions"
import { nodeLink } from "./node-links"
import { StatusBadge } from "./status-badge"
import { ValueView } from "./value-view"

export interface NodeDetailProps {
  nodeId: string | null
  onNavigate: (id: string) => void
  refreshKey: number
  onChanged: () => void
}

/** Ficha de un dato de la memoria. */
export function NodeDetail({ nodeId, ...props }: NodeDetailProps) {
  if (!nodeId) return <EmptyState title="Elige un dato de la lista" description="Aquí verás qué dice, de dónde salió y con qué se relaciona." />
  // key: al cambiar de dato no queda en pantalla nada del anterior.
  return <Loaded key={nodeId} nodeId={nodeId} {...props} />
}

function Loaded({ nodeId, onNavigate, refreshKey, onChanged }: NodeDetailProps & { nodeId: string }) {
  const query = useApiQuery(async () => unwrapAction(await getKnowledgeNode(nodeId)), [refreshKey])
  if (query.status === 404) {
    return (
      <EmptyState
        title="Este dato ya no está disponible para ti"
        description="Puede que haya cambiado desde que se cargó la lista."
        action={
          <Button variant="outline" onClick={onChanged}>
            Actualizar la lista
          </Button>
        }
      />
    )
  }
  if (query.error) return <ErrorState description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
  if (!query.data) return <LoadingState label="Cargando la ficha" rows={6} />
  return <Sheet node={query.data} onNavigate={onNavigate} onChanged={onChanged} />
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
    </section>
  )
}

type Related = { id: string; relation: string; node: KnowledgeNodeSummary }

/** Los datos relacionados, juntos los que se dicen igual. */
function Relations({ related, onNavigate }: { related: Related[]; onNavigate: (id: string) => void }) {
  if (related.length === 0) return <p className="text-sm text-muted-foreground">Todavía no se relaciona con nada.</p>
  const groups = new Map<string, Related[]>()
  for (const r of related) groups.set(r.relation, [...(groups.get(r.relation) ?? []), r])
  return (
    <div className="space-y-2">
      {[...groups].map(([relation, group]) => (
        <div key={relation}>
          <p className="text-xs text-muted-foreground">{relation}</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {group.map((r) => (
              <li key={r.id} className="min-w-0">
                <Button variant="outline" size="sm" className="max-w-full" onClick={() => onNavigate(r.node.id)}>
                  <span className="truncate">{nodeName(r.node)}</span>
                  <span className="font-normal text-muted-foreground">{typeLabel(r.node.type)}</span>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="inline">{label}: </dt>
      <dd className="inline text-foreground">{children}</dd>
    </div>
  )
}

function Sheet({ node, onNavigate, onChanged }: { node: KnowledgeNodeDetail; onNavigate: (id: string) => void; onChanged: () => void }) {
  const { can } = usePermissions()
  const myId = useSession().me.user.id
  const link = nodeLink(node, can)
  const proposed = node.status === "INFERRED" || node.status === "PENDING"
  const related = [
    ...node.outgoing.map((e) => ({ id: e.id, relation: relationLabel(e.relation), node: e.to })),
    ...node.incoming.map((e) => ({ id: e.id, relation: relationLabel(e.relation, "in"), node: e.from })),
  ]

  return (
    <article aria-labelledby="brain-node-title" className="space-y-4">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="brain-node-title" className="min-w-0 text-lg font-semibold break-words">
            {nodeName(node)}
          </h3>
          <StatusBadge status={node.status} />
        </div>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <Fact label="Tipo">{typeLabel(node.type)}</Fact>
          <Fact label="Apartado">{layerLabel(node.layer)}</Fact>
          <Fact label="Origen">{originName(node.origin, node.history, myId)}</Fact>
          {node.confidence !== null && node.confidence !== undefined && <Fact label="Seguridad">{Math.round(node.confidence * 100)} %</Fact>}
        </dl>
        {proposed && (
          <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Todavía no se da por cierto: no se usa como un hecho {can("cerebro.editar") ? "hasta que lo confirmes" : "hasta que alguien con permiso lo confirme"}.
          </p>
        )}
        {link && (
          <Link href={link.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {link.label}
            <ArrowRight aria-hidden />
          </Link>
        )}
        <CurationActions key={`${node.id}:${node.status}`} node={node} onChanged={onChanged} />
      </header>

      <Section title="Qué sabemos">
        <ValueView value={node.value} />
      </Section>

      <Section title="Relaciones">
        <Relations related={related} onNavigate={onNavigate} />
      </Section>

      <Section title="Fechas">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Válido desde</dt>
          <dd>{formatDateTime(node.validFrom)}</dd>
          <dt className="text-muted-foreground">Válido hasta</dt>
          <dd>{node.validTo ? formatDateTime(node.validTo) : "Sigue valiendo"}</dd>
          <dt className="text-muted-foreground">Revisado</dt>
          <dd>{node.curatedAt ? formatDateTime(node.curatedAt) : "Nadie lo ha revisado todavía"}</dd>
        </dl>
      </Section>

      <Section title="Historial">
        {node.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin cambios registrados.</p>
        ) : (
          <ol className="space-y-2">
            {node.history.map((h) => (
              <li key={h.id} className="rounded-md border border-border p-2 text-xs">
                <p className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{historyLabel(h.action)}</span>
                  <span className="text-muted-foreground">
                    {actorName(h, myId)} · {formatDateTime(h.occurredAt)}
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

      <Section title="¿Por qué lo sabemos?">
        <p className="text-sm">{originExplanation(node.origin, node.history, myId)}</p>
        {node.sourceEvents.length > 0 && (
          <ul className="space-y-1 text-xs">
            {node.sourceEvents.map((ev) => (
              <li key={ev.id} className="flex flex-wrap gap-x-2">
                <span>{sourceEventLabel(ev.type)}</span>
                <span className="text-muted-foreground">{formatDateTime(ev.occurredAt)}</span>
                {ev.error && <span className="text-destructive">No se pudo incorporar</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </article>
  )
}
