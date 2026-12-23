"use client"

import "@xyflow/react/style.css"

import { useMemo, useState, type CSSProperties } from "react"
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import {
  Building2,
  Circle,
  FileText,
  Flag,
  FolderTree,
  Gavel,
  Languages,
  Lightbulb,
  ListChecks,
  MessageSquare,
  Package,
  Radio,
  ScrollText,
  SlidersHorizontal,
  Store,
  Tag,
  Target,
  TrendingUp,
  Trophy,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react"
import { cn } from "cn"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { KnowledgeNeighbors, KnowledgeStatus } from "@/lib/api/knowledge-types"
import { getKnowledgeNeighbors } from "@/server-actions/knowledge"
import { nodeName, relationLabel, statusLabel, statusStyle, typeLabel } from "./labels"

const TYPE_ICONS: Record<string, LucideIcon> = {
  COMPANY_SELF: Building2,
  Person: Building2,
  COMPETITOR: Store,
  MARKET: Target,
  PRODUCT: Package,
  CATEGORY: FolderTree,
  BRAND: Tag,
  CHANNEL: Radio,
  RECIPE: ScrollText,
  PRICE_EVENT: TrendingUp,
  TREND: TrendingUp,
  REPORT: FileText,
  DECISION: Gavel,
  FACT: Flag,
  PREFERENCE: SlidersHorizontal,
  Preference: SlidersHorizontal,
  Exclusion: XCircle,
  Goal: Target,
  Skill: Wrench,
  Technology: Wrench,
  Language: Languages,
  Learning: Lightbulb,
  CONVERSATION: MessageSquare,
  Plan: ListChecks,
  PLAN: ListChecks,
  PlanOutcome: Trophy,
}

type KnowledgeFlowNode = Node<
  {
    label: string
    type: string
    status: KnowledgeStatus
    isCenter: boolean
    onSelect: (id: string) => void
  },
  "knowledge"
>

function KnowledgeNodeCard({ id, data }: NodeProps<KnowledgeFlowNode>) {
  const Icon = Object.hasOwn(TYPE_ICONS, data.type) ? TYPE_ICONS[data.type] : Circle
  return (
    <>
      <Handle type="target" position={Position.Top} className="opacity-0" isConnectable={false} />
      <button
        type="button"
        onClick={() => data.onSelect(id)}
        aria-current={data.isCenter ? "true" : undefined}
        aria-label={`${data.label}, ${typeLabel(data.type)}, ${statusLabel(data.status)}`}
        className={cn(
          "pointer-events-auto flex max-w-48 items-center gap-1.5 rounded-lg border-2 bg-card px-2 py-1 text-xs text-card-foreground shadow-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
          statusStyle(data.status).border,
          data.isCenter && "ring-2 ring-primary",
          data.status === "REJECTED" && "border-dashed opacity-70",
        )}
      >
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate font-medium">{data.label}</span>
      </button>
      <Handle type="source" position={Position.Bottom} className="opacity-0" isConnectable={false} />
    </>
  )
}

const nodeTypes = { knowledge: KnowledgeNodeCard }

const ARIA_LABELS = {
  "controls.ariaLabel": "Controles del esquema",
  "controls.zoomIn.ariaLabel": "Acercar",
  "controls.zoomOut.ariaLabel": "Alejar",
  "controls.fitView.ariaLabel": "Ver todo",
}

// Tokens del tema para que React Flow siga el modo claro/oscuro.
const flowTheme = {
  "--xy-background-color": "transparent",
  "--xy-edge-stroke": "var(--muted-foreground)",
  "--xy-edge-label-background-color": "var(--background)",
  "--xy-edge-label-color": "var(--foreground)",
  "--xy-controls-button-background-color": "var(--card)",
  "--xy-controls-button-background-color-hover": "var(--muted)",
  "--xy-controls-button-color": "var(--foreground)",
  "--xy-controls-button-border-color": "var(--border)",
  "--xy-background-pattern-color": "var(--border)",
} as CSSProperties

/** En pantallas estrechas el esquema se lee mal: se empieza por la lista. */
const isNarrow = () => window.matchMedia?.("(max-width: 639px)").matches ?? false

interface NodeGraphProps {
  nodeId: string
  onSelect: (id: string) => void
}

/** Con qué se relaciona un dato: en un esquema y, con lo mismo, en una lista. */
export function NodeGraph({ nodeId, onSelect }: NodeGraphProps) {
  const [depth, setDepth] = useState<1 | 2>(1)
  const [includeRejected, setIncludeRejected] = useState(false)
  const query = useApiQuery(
    async () => unwrapAction(await getKnowledgeNeighbors(nodeId, depth, includeRejected)),
    [nodeId, depth, includeRejected],
  )
  const data = query.data

  return (
    <section aria-label="Con qué se relaciona" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <RadioGroup
          aria-label="Hasta dónde llegar"
          value={depth}
          onValueChange={(next) => setDepth(next as 1 | 2)}
          className="flex w-auto flex-wrap gap-x-4 gap-y-2"
        >
          <Label className="font-normal">
            <RadioGroupItem value={1} />
            Solo sus relaciones
          </Label>
          <Label className="font-normal">
            <RadioGroupItem value={2} />
            También las de sus relacionados
          </Label>
        </RadioGroup>
        <Label className="font-normal">
          <Switch checked={includeRejected} onCheckedChange={setIncludeRejected} />
          Enseñar lo rechazado
        </Label>
      </div>

      {query.error ? (
        <ErrorState description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
      ) : !data || data.center !== nodeId ? (
        <LoadingState label="Cargando las relaciones" rows={6} />
      ) : data.edges.length === 0 ? (
        <EmptyState title="Todavía no se relaciona con nada" />
      ) : (
        <>
          {data.truncated && (
            <p role="status" className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
              Hay mucho relacionado: aquí salen solo los {data.nodes.length} datos más cercanos.
            </p>
          )}
          <Tabs defaultValue={isNarrow() ? "list" : "map"}>
            <TabsList aria-label="Cómo verlo">
              <TabsTrigger value="map">Esquema</TabsTrigger>
              <TabsTrigger value="list">Lista</TabsTrigger>
            </TabsList>
            <TabsContent value="map" reveal={false}>
              <RelationMap data={data} onSelect={onSelect} />
            </TabsContent>
            <TabsContent value="list" reveal={false}>
              <RelationList data={data} onSelect={onSelect} />
            </TabsContent>
          </Tabs>
        </>
      )}
    </section>
  )
}

type ViewProps = { data: KnowledgeNeighbors; onSelect: (id: string) => void }

function RelationMap({ data, onSelect }: ViewProps) {
  const flow = useMemo(() => {
    const nodes: KnowledgeFlowNode[] = data.nodes.map((n) => ({
      id: n.id,
      type: "knowledge",
      position: { x: n.x, y: n.y },
      origin: [0.5, 0.5],
      draggable: false,
      selectable: false,
      // El botón de dentro ya recibe el foco.
      focusable: false,
      data: { label: nodeName(n), type: n.type, status: n.status, isCenter: n.id === data.center, onSelect },
    }))
    const edges: Edge[] = data.edges.map((e) => ({
      id: e.id,
      source: e.fromId,
      target: e.toId,
      label: relationLabel(e.relation),
      focusable: false,
      selectable: false,
      style: e.status === "REJECTED" ? { strokeDasharray: "4 4" } : undefined,
    }))
    return { nodes, edges }
  }, [data, onSelect])

  return (
    <div className="h-80 rounded-lg border border-border sm:h-[28rem]" style={flowTheme}>
      <ReactFlow
        key={data.center}
        nodes={flow.nodes}
        edges={flow.edges}
        nodeTypes={nodeTypes}
        ariaLabelConfig={ARIA_LABELS}
        fitView
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
        minZoom={0.2}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  )
}

function RelationList({ data, onSelect }: ViewProps) {
  const names = new Map(data.nodes.map((n) => [n.id, nodeName(n)]))
  const open = (id: string) => (
    <Button variant="link" className="h-auto max-w-full p-0 text-left whitespace-normal" aria-current={id === data.center ? "true" : undefined} onClick={() => onSelect(id)}>
      {names.get(id)}
    </Button>
  )
  return (
    <ul aria-label="Relaciones" className="divide-y divide-border rounded-lg border border-border text-sm">
      {data.edges.map((e) => (
        <li key={e.id} className="px-3 py-2">
          {open(e.fromId)} <span className="text-muted-foreground">{relationLabel(e.relation)}</span> {open(e.toId)}
        </li>
      ))}
    </ul>
  )
}
