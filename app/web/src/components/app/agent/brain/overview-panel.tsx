"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Download, RefreshCw } from "lucide-react"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { EmptyState } from "@/components/ui/empty-state"
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  KNOWLEDGE_LAYERS,
  KNOWLEDGE_STATUSES,
  type KnowledgeOverview,
  type KnowledgeProjectResult,
} from "@/lib/api/knowledge-types"
import { rebuildKnowledge } from "@/server-actions/knowledge"
import {
  countByLabel,
  formatDateTime,
  LAYER_DESCRIPTIONS,
  LAYER_LABELS,
  LAYER_STYLES,
  nodeName,
  STATUS_LABELS,
  STATUS_STYLES,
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
        aria-label={`Lo que ves, por estado: ${KNOWLEDGE_STATUSES.map(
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
        aria-label={`Últimos 30 días: ${total === 1 ? "1 dato nuevo" : `${total} datos nuevos`}`}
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
      <ul className="flex flex-wrap gap-x-4 text-xs" aria-label="Leyenda de apartados">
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

/** Recuento por tipo, con los tipos agrupados. */
function TypeTable({ byType }: { byType: KnowledgeOverview["byType"] }) {
  const rows = countByLabel(byType)
  const groups = [...new Set(rows.map((row) => row.group))]
  return (
    <Table density="compact">
      <TableCaption className="sr-only">Datos que ves, por tipo y estado</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Tipo</TableHead>
          <TableHead scope="col" align="end">Total</TableHead>
          {KNOWLEDGE_STATUSES.map((s) => (
            <TableHead key={s} scope="col" align="end">
              {STATUS_LABELS[s]}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      {groups.map((group) => (
        <TableBody key={group}>
          <TableRow className="bg-muted/40">
            <th scope="rowgroup" colSpan={KNOWLEDGE_STATUSES.length + 2} className="h-8 px-2 text-left text-xs font-medium text-muted-foreground">
              {group}
            </th>
          </TableRow>
          {rows
            .filter((row) => row.group === group)
            .map((row) => (
              <TableRow key={row.label}>
                <th scope="row" className="h-8 px-2 text-left font-normal whitespace-nowrap">
                  {row.label}
                </th>
                <TableCell align="end" className="tabular-nums">
                  {row.total}
                </TableCell>
                {KNOWLEDGE_STATUSES.map((s) => (
                  <TableCell key={s} align="end" className="text-muted-foreground tabular-nums">
                    {row.byStatus[s] ?? 0}
                  </TableCell>
                ))}
              </TableRow>
            ))}
        </TableBody>
      ))}
    </Table>
  )
}

/** Lo que cambió al poner la memoria al día, de lo que ve quien lo pide. */
function rebuiltMessage({ nodes, obsoleted }: KnowledgeProjectResult) {
  const parts = [
    ...(nodes > 0 ? [nodes === 1 ? "1 dato nuevo para ti" : `${nodes} datos nuevos para ti`] : []),
    ...(obsoleted > 0 ? [obsoleted === 1 ? "1 que ya no vale" : `${obsoleted} que ya no valen`] : []),
  ]
  return `Memoria al día: ${parts.join(" y ") || "nada nuevo para ti"}.`
}

export function OverviewPanel({ overview, onOpenNode, onRebuilt }: OverviewPanelProps) {
  const router = useRouter()
  const [rebuilding, startRebuild] = useTransition()
  const { can } = usePermissions()
  const seesAllEvents = can("ia.aprobar") && can("cerebro.editar")
  const toReview = (overview.byStatus.PENDING ?? 0) + (overview.byStatus.INFERRED ?? 0)

  function rebuild() {
    startRebuild(async () => {
      const result = await rebuildKnowledge()
      if (result.error !== null) {
        toast.error(`No se pudo poner al día la memoria: ${result.error}`)
        return
      }
      toast.success(rebuiltMessage(result.data))
      router.refresh()
      onRebuilt()
    })
  }

  const rebuildButton = (
    <Can permission="cerebro.editar">
      <Button variant="outline" size="sm" onClick={rebuild} disabled={rebuilding}>
        <RefreshCw className={rebuilding ? "animate-spin" : undefined} aria-hidden />
        {rebuilding ? "Poniendo al día…" : "Poner al día"}
      </Button>
    </Can>
  )

  if (overview.totals.nodes === 0) {
    return (
      <EmptyState
        title="Todavía no hay nada que enseñarte"
        description="La memoria se llena a medida que se usa Chismoso."
        action={rebuildButton}
      />
    )
  }

  return (
    <div className="space-y-4">
      <Reveal className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">Memoria de la empresa</h2>
          <p className="text-sm text-muted-foreground">Estos números cuentan solo lo que tú puedes ver.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {rebuildButton}
          <a href="/api/knowledge/export" download className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download aria-hidden />
            Descargar una copia
          </a>
        </div>
      </Reveal>

      <ul aria-label="Totales de lo que ves" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Kpi index={0} label="Datos" value={overview.totals.nodes} />
        <Kpi index={1} label="Relaciones" value={overview.totals.edges} />
        <Kpi index={2} label="Confirmados" value={overview.byStatus.CONFIRMED ?? 0} />
        <Kpi index={3} label="Por revisar" value={toReview} />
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
            <CardTitle>Por apartado</CardTitle>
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
          <CardContent>
            <TypeTable byType={overview.byType} />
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
                        <span className="font-medium">{nodeName(node)}</span>{" "}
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
            <CardTitle>Datos nuevos en 30 días</CardTitle>
          </CardHeader>
          <CardContent>
            <Timeline overview={overview} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Novedades por incorporar</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Lo que pasa en Chismoso entra solo en la memoria.{seesAllEvents ? "" : " Solo cuenta las tuyas."}
            </p>
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">En espera</dt>
                <dd className="text-lg font-semibold tabular-nums">{overview.ledger.pending}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Con fallos</dt>
                <dd
                  className={`text-lg font-semibold tabular-nums ${overview.ledger.failed > 0 ? "text-destructive" : ""}`}
                >
                  {overview.ledger.failed}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Última incorporada</dt>
                <dd className="text-sm">{formatDateTime(overview.ledger.lastProcessedAt)}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
      </RevealGroup>
    </div>
  )
}
