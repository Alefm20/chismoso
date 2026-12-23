"use client"

import "@xyflow/react/style.css"

import { useEffect, useMemo, useState, type CSSProperties } from "react"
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
  Award,
  Briefcase,
  Building2,
  Circle,
  Code2,
  FileCheck2,
  FolderGit2,
  GraduationCap,
  Languages,
  Lightbulb,
  Link2,
  ListChecks,
  Radar,
  Rss,
  Search,
  SlidersHorizontal,
  Target,
  Trophy,
  User,
  Wrench,
  XCircle,
  type LucideIcon,
} from "lucide-react"
import { cn } from "cn"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import type { KnowledgeNeighbors, KnowledgeStatus } from "@/lib/api/knowledge-types"
import { getKnowledgeNeighbors } from "@/server-actions/knowledge"
import { STATUS_LABELS, STATUS_STYLES, relationLabel, typeLabel } from "./labels"

const TYPE_ICONS: Record<string, LucideIcon> = {
  Person: User,
  Technology: Code2,
  Skill: Wrench,
  Experience: Briefcase,
  Education: GraduationCap,
  Language: Languages,
  Project: FolderGit2,
  Achievement: Award,
  Link: Link2,
  Preference: SlidersHorizontal,
  Exclusion: XCircle,
  Goal: Target,
  Company: Building2,
  Opportunity: Briefcase,
  Application: FileCheck2,
  Search: Search,
  SearchRun: Radar,
  Source: Rss,
  Learning: Lightbulb,
  Plan: ListChecks,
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
  const Icon = TYPE_ICONS[data.type] ?? Circle
  return (
    <>
      <Handle type="target" position={Position.Top} className="opacity-0" isConnectable={false} />
      <button
        type="button"
        onClick={() => data.onSelect(id)}
        aria-current={data.isCenter ? "true" : undefined}
        aria-label={`${data.label}, ${typeLabel(data.type)}, ${STATUS_LABELS[data.status]}`}
        className={cn(
          "pointer-events-auto flex max-w-48 items-center gap-1.5 rounded-lg border-2 bg-card px-2 py-1 text-xs text-card-foreground shadow-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
          STATUS_STYLES[data.status].border,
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

interface NodeGraphProps {
  nodeId: string
  onSelect: (id: string) => void
}

export function NodeGraph({ nodeId, onSelect }: NodeGraphProps) {
  const [depth, setDepth] = useState<1 | 2>(1)
  const [includeRejected, setIncludeRejected] = useState(false)
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; data: KnowledgeNeighbors }
  >({ kind: "loading" })

  useEffect(() => {
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect -- estado de carga al recentrar
    setState({ kind: "loading" })
    getKnowledgeNeighbors(nodeId, depth, includeRejected).then((result) => {
      if (cancelled) return
      setState(
        result.error !== null
          ? { kind: "error", message: result.error }
          : { kind: "ready", data: result.data },
      )
    })
    return () => {
      cancelled = true
    }
  }, [nodeId, depth, includeRejected])

  const flow = useMemo(() => {
    if (state.kind !== "ready") return null
    const { data } = state
    const nodes: KnowledgeFlowNode[] = data.nodes.map((n) => ({
      id: n.id,
      type: "knowledge",
      position: { x: n.x, y: n.y },
      origin: [0.5, 0.5],
      draggable: false,
      selectable: false,
      focusable: false,
      data: {
        label: n.label,
        type: n.type,
        status: n.status,
        isCenter: n.id === data.center,
        onSelect,
      },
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
    const labels = new Map(data.nodes.map((n) => [n.id, n.label]))
    const descriptions = data.edges.map(
      (e) =>
        `${labels.get(e.fromId) ?? e.fromId} ${relationLabel(e.relation)} ${labels.get(e.toId) ?? e.toId}`,
    )
    return { nodes, edges, descriptions }
  }, [state, onSelect])

  return (
    <section aria-label="Grafo del vecindario" className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <fieldset className="flex items-center gap-3">
          <legend className="sr-only">Profundidad</legend>
          {([1, 2] as const).map((d) => (
            <label key={d} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="brain-graph-depth"
                value={d}
                checked={depth === d}
                onChange={() => setDepth(d)}
                aria-label={`Profundidad ${d}`}
                className="accent-primary focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <span aria-hidden>{d === 1 ? "1 salto" : "2 saltos"}</span>
            </label>
          ))}
        </fieldset>
        <label className="flex items-center gap-2">
          <Switch
            checked={includeRejected}
            onCheckedChange={(checked) => setIncludeRejected(checked)}
            aria-label="Mostrar rechazados"
          />
          <span aria-hidden>Mostrar rechazados</span>
        </label>
      </div>

      {state.kind === "loading" && (
        <Skeleton className="h-80 w-full" aria-busy="true" aria-label="Cargando grafo" />
      )}
      {state.kind === "error" && (
        <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">
          No se pudo cargar el grafo: {state.message}
        </p>
      )}
      {state.kind === "ready" && flow && (
        <>
          {state.data.truncated && (
            <p role="status" className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
              Se muestran solo los {state.data.nodes.length} nodos más cercanos; el vecindario
              completo es mayor.
            </p>
          )}
          <div className="h-80 rounded-lg border border-border sm:h-[28rem]" style={flowTheme}>
            <ReactFlow
              key={state.data.center}
              nodes={flow.nodes}
              edges={flow.edges}
              nodeTypes={nodeTypes}
              fitView
              nodesConnectable={false}
              proOptions={{ hideAttribution: true }}
              minZoom={0.2}
            >
              <Background />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer rounded outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              Relaciones en texto ({flow.descriptions.length})
            </summary>
            <ul className="mt-1 space-y-0.5">
              {flow.descriptions.map((d, i) => (
                <li key={state.data.edges[i].id}>{d}</li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  )
}
