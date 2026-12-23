"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Download, RefreshCw } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  KNOWLEDGE_LAYERS,
  KNOWLEDGE_STATUSES,
  type KnowledgeOverview,
} from "@/lib/api/knowledge-types"
import { rebuildKnowledge } from "@/server-actions/knowledge"
import {
  LAYER_DESCRIPTIONS,
  LAYER_LABELS,
  LAYER_STYLES,
  STATUS_LABELS,
  STATUS_STYLES,
  formatDateTime,
  typeLabel,
} from "./labels"
import { StatusBadge } from "./status-badge"
import { Reveal, RevealGroup } from "@/components/ui/reveal"

interface OverviewPanelProps {
  overview: KnowledgeOverview
  onOpenNode: (id: string) => void
  onRebuilt: () => void
}

// Escalonado de la entrada: KPIs, luego las tarjetas, luego sus filas.
const KPI_STAGGER = 0.06
const CARDS_DELAY = 0.3
const CARD_STAGGER = 0.08
const ROWS_DELAY = 0.45
const ROW_STAGGER = 0.03

function Kpi({ label, value, index }: { label: string; value: number; index: number }) {
  return (
    <Reveal as="li" delay={index * KPI_STAGGER} className="rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </Reveal>
  )
}

function StatusBreakdown({ overview }: { overview: KnowledgeOverview }) {
  const total = KNOWLEDGE_STATUSES.reduce((sum, s) => sum + (overview.byStatus[s] ?? 0), 0)
  return (
    <div className="space-y-2">
      <div
        className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`Desglose por estado: ${KNOWLEDGE_STATUSES.map(
          (s) => `${STATUS_LABELS[s]} ${overview.byStatus[s] ?? 0}`,
        ).join(", ")}`}
      >
        {total > 0 &&
          KNOWLEDGE_STATUSES.map((s) =>
            overview.byStatus[s] ? (
              <div
                key={s}
                className={STATUS_STYLES[s].bar}
                style={{ width: `${((overview.byStatus[s] ?? 0) / total) * 100}%` }}
              />
            ) : null,
          )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Leyenda de estados">
        {KNOWLEDGE_STATUSES.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span className={`size-2.5 rounded-full ${STATUS_STYLES[s].bar}`} aria-hidden />
            {STATUS_LABELS[s]} <span className="tabular-nums text-muted-foreground">{overview.byStatus[s] ?? 0}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Timeline({ overview }: { overview: KnowledgeOverview }) {
  const max = Math.max(
    1,
    ...overview.timeline.map((d) => d.SEMANTIC + d.EPISODIC + d.STRATEGIC),
  )
  const total = overview.timeline.reduce((s, d) => s + d.SEMANTIC + d.EPISODIC + d.STRATEGIC, 0)
  return (
    <div className="space-y-2">
      <div
        role="img"
        aria-label={`Evolución de 30 días: ${total} nodos nuevos`}
        className="flex h-28 items-end gap-0.5"
      >
        {overview.timeline.map((d) => {
          const dayTotal = d.SEMANTIC + d.EPISODIC + d.STRATEGIC
          return (
            <div
              key={d.date}
              title={`${d.date}: ${dayTotal}`}
              className="flex h-full flex-1 flex-col-reverse"
            >
              {KNOWLEDGE_LAYERS.map((layer) =>
                d[layer] > 0 ? (
                  <div
                    key={layer}
                    className={LAYER_STYLES[layer]}
                    style={{ height: `${(d[layer] / max) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
          )
        })}
      </div>
      <ul className="flex flex-wrap gap-x-4 text-xs" aria-label="Leyenda de capas">
        {KNOWLEDGE_LAYERS.map((layer) => (
          <li key={layer} className="flex items-center gap-1.5">
            <span className={`size-2.5 rounded-sm ${LAYER_STYLES[layer]}`} aria-hidden />
            {LAYER_LABELS[layer]}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function OverviewPanel({ overview, onOpenNode, onRebuilt }: OverviewPanelProps) {
  const router = useRouter()
  const [rebuilding, startRebuild] = useTransition()
  const pendingValidation = (overview.byStatus.PENDING ?? 0) + (overview.byStatus.INFERRED ?? 0)

  function rebuild() {
    startRebuild(async () => {
      const result = await rebuildKnowledge()
      if (result.error !== null) {
        toast.error(`No se pudo reconstruir el cerebro: ${result.error}`)
        return
      }
      toast.success(
        `Cerebro reconstruido: ${result.data.nodes} nodos, ${result.data.edges} relaciones, ${result.data.obsoleted} obsoletos`,
      )
      router.refresh()
      onRebuilt()
    })
  }

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={rebuild} disabled={rebuilding}>
        <RefreshCw className={rebuilding ? "animate-spin" : undefined} aria-hidden />
        {rebuilding ? "Reconstruyendo…" : "Reconstruir cerebro"}
      </Button>
      <a
        href="/api/knowledge/export"
        download="graph.json"
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        <Download aria-hidden />
        Exportar graph.json
      </a>
    </div>
  )

  if (overview.totals.nodes === 0) {
    return (
      <div className="space-y-3 rounded-lg border border-dashed border-border p-6 text-center">
        <p className="text-sm text-muted-foreground">
          El cerebro todavía está vacío. Se llenará a medida que completes tu perfil y uses la
          aplicación, o puedes reconstruirlo ahora.
        </p>
        <div className="flex justify-center">{actions}</div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <Reveal className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Resumen</h2>
        {actions}
      </Reveal>

      <ul aria-label="Indicadores del cerebro" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi index={0} label="Nodos" value={overview.totals.nodes} />
        <Kpi index={1} label="Relaciones" value={overview.totals.edges} />
        <Kpi index={2} label="Confirmados" value={overview.byStatus.CONFIRMED ?? 0} />
        <Kpi index={3} label="Pendientes de validar" value={pendingValidation} />
        <Kpi index={4} label="Obsoletos" value={overview.byStatus.OBSOLETE ?? 0} />
      </ul>

      <RevealGroup
        className="grid gap-4 lg:grid-cols-2"
        delay={CARDS_DELAY}
        stagger={CARD_STAGGER}
        fill
      >
        <Card>
          <CardHeader>
            <CardTitle>Por estado</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusBreakdown overview={overview} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Capas</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {KNOWLEDGE_LAYERS.map((layer, i) => (
                <Reveal
                  as="li"
                  key={layer}
                  delay={ROWS_DELAY + i * ROW_STAGGER}
                  className="flex items-start gap-2 text-sm"
                >
                  <span className={`mt-1.5 size-2.5 shrink-0 rounded-sm ${LAYER_STYLES[layer]}`} aria-hidden />
                  <div className="flex-1">
                    <span className="font-medium">{LAYER_LABELS[layer]}</span>{" "}
                    <span className="tabular-nums text-muted-foreground">
                      ({overview.byLayer[layer] ?? 0})
                    </span>
                    <p className="text-xs text-muted-foreground">{LAYER_DESCRIPTIONS[layer]}</p>
                  </div>
                </Reveal>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Por tipo</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Nodos por tipo y estado</caption>
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-1 pr-2 font-medium">Tipo</th>
                  <th scope="col" className="py-1 pr-2 text-right font-medium">Total</th>
                  {KNOWLEDGE_STATUSES.map((s) => (
                    <th key={s} scope="col" className="py-1 pr-2 text-right font-medium">
                      {STATUS_LABELS[s]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {overview.byType.map((row, i) => (
                  <Reveal
                    as="tr"
                    key={row.type}
                    delay={ROWS_DELAY + i * ROW_STAGGER}
                    className="border-t border-border"
                  >
                    <td className="py-1 pr-2">{typeLabel(row.type)}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{row.total}</td>
                    {KNOWLEDGE_STATUSES.map((s) => (
                      <td key={s} className="py-1 pr-2 text-right tabular-nums text-muted-foreground">
                        {row.byStatus[s] ?? 0}
                      </td>
                    ))}
                  </Reveal>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Últimas actualizaciones</CardTitle>
          </CardHeader>
          <CardContent>
            {overview.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin actualizaciones recientes.</p>
            ) : (
              <ul className="space-y-1">
                {overview.recent.map((node, i) => (
                  <Reveal as="li" key={node.id} delay={ROWS_DELAY + i * ROW_STAGGER}>
                    <button
                      type="button"
                      onClick={() => onOpenNode(node.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <span className="min-w-0 truncate">
                        <span className="font-medium">{node.label}</span>{" "}
                        <span className="text-xs text-muted-foreground">
                          {typeLabel(node.type)} · {formatDateTime(node.updatedAt)}
                        </span>
                      </span>
                      <StatusBadge status={node.status} />
                    </button>
                  </Reveal>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Evolución (30 días)</CardTitle>
          </CardHeader>
          <CardContent>
            <Timeline overview={overview} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Procesamiento de eventos</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Pendientes</dt>
                <dd className="text-lg font-semibold tabular-nums">{overview.ledger.pending}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Fallidos</dt>
                <dd
                  className={`text-lg font-semibold tabular-nums ${overview.ledger.failed > 0 ? "text-destructive" : ""}`}
                >
                  {overview.ledger.failed}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Último procesado</dt>
                <dd className="text-sm">{formatDateTime(overview.ledger.lastProcessedAt)}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
      </RevealGroup>
    </div>
  )
}
