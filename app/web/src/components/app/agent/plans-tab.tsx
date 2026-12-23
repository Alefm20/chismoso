"use client"

import { useEffect, useRef, useState } from "react"
import { ListChecks } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useOptionalPlanActivity } from "@/components/assistant/state/plan-activity-provider"
import { PlanGraphDialog } from "@/components/assistant/plans/plan-graph-dialog"
import { PlanStatusBadge, budgetText } from "@/components/assistant/plans/plan-parts"
import { skillName } from "@/components/assistant/plans/labels"
import type { AgentPlan, AgentPlanList } from "@/lib/api/agent-plan-types"
import { formatDate } from "./runs-tab"

export const PLANS_PAGE_SIZE = 10

export type PlansFilter = "active" | "all" | "attention"

const FILTERS: { value: PlansFilter; label: string }[] = [
  { value: "active", label: "Activos" },
  { value: "all", label: "Todos" },
  { value: "attention", label: "Requieren atención" },
]

const EMPTY_TEXT: Record<PlansFilter, string> = {
  active: "No hay planes en marcha ahora mismo.",
  all: "Aún no hay planes. El asistente los propone en el chat cuando una tarea es larga.",
  attention: "Ningún plan necesita tu atención.",
}

export function plansQuery(filter: PlansFilter, offset: number): string {
  const q = new URLSearchParams()
  if (filter === "active") q.set("active", "true")
  if (filter === "attention") q.set("status", "NEEDS_ATTENTION")
  q.set("limit", String(PLANS_PAGE_SIZE))
  q.set("offset", String(offset))
  return q.toString()
}

export function stepsProgress(plan: AgentPlan): string {
  const done = plan.steps.filter((s) => s.status === "DONE" || s.status === "DONE_WITH_CONCERNS").length
  return `${done}/${plan.steps.length}`
}

// Una fila de la lista: abre el grafo del plan. También la usa la galería.
export function PlanRow({ plan, onOpen }: { plan: AgentPlan; onOpen: (id: string) => void }) {
  return (
    <TableRow>
      <TableCell className="max-w-64">
        <button
          type="button"
          onClick={() => onOpen(plan.id)}
          className="truncate text-left underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {plan.title}
        </button>
      </TableCell>
      <TableCell>{skillName(plan.skill)}</TableCell>
      <TableCell>
        <PlanStatusBadge status={plan.status} />
      </TableCell>
      <TableCell>
        <span className="sr-only">Pasos hechos: </span>
        {stepsProgress(plan)}
      </TableCell>
      <TableCell title={budgetText(plan.budget)}>
        {plan.claudeCalls}/{plan.budget.maxClaudeCalls} llamadas · {plan.tokensUsed.toLocaleString("es-ES")} tokens
      </TableCell>
      <TableCell>{formatDate(plan.startedAt ?? plan.createdAt)}</TableCell>
    </TableRow>
  )
}

export function PlansTab() {
  const [filter, setFilter] = useState<PlansFilter>("active")
  const [offset, setOffset] = useState(0)
  const [list, setList] = useState<AgentPlanList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  const [attempt, setAttempt] = useState(0)
  const [loadedKey, setLoadedKey] = useState("")
  const key = `${filter}:${offset}`
  const busy = list !== null && loadedKey !== key

  // La actividad cambió (un plan avanzó o terminó): se vuelve a pedir la lista con debounce.
  const activity = useOptionalPlanActivity()?.activity
  const signature = activity
    ? JSON.stringify([activity.plans.map((p) => `${p.id}:${p.status}`), activity.steps.map((s) => `${s.planId}:${s.order}:${s.status}`)])
    : ""
  const lastSignature = useRef(signature)
  useEffect(() => {
    if (lastSignature.current === signature) return
    lastSignature.current = signature
    const t = window.setTimeout(() => setAttempt((n) => n + 1), 1000)
    return () => window.clearTimeout(t)
  }, [signature])

  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/agent-plans?${plansQuery(filter, offset)}`, { cache: "no-store", signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status))
        return res.json() as Promise<AgentPlanList>
      })
      .then((data) => {
        if (controller.signal.aborted) return
        setList(data)
        setLoadedKey(`${filter}:${offset}`)
        setError(null)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("No se pudieron cargar los planes.")
      })
    return () => controller.abort()
  }, [filter, offset, attempt])

  function choose(next: PlansFilter) {
    if (next === filter) return
    setFilter(next)
    setOffset(0)
    setList(null)
    setError(null)
  }
  function retry() {
    setError(null)
    setList(null)
    setAttempt((n) => n + 1)
  }

  const loading = list === null && error === null
  const total = list?.total ?? 0
  const shownOffset = list?.offset ?? offset
  const from = total === 0 ? 0 : shownOffset + 1
  const to = Math.min(shownOffset + PLANS_PAGE_SIZE, total)

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Filtrar planes" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            type="button"
            size="sm"
            variant={filter === f.value ? "default" : "outline"}
            aria-pressed={filter === f.value}
            onClick={() => choose(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {loading && (
        <div role="status" aria-label="Cargando planes" className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
          {error}
          <Button type="button" size="sm" variant="outline" onClick={retry}>
            Reintentar
          </Button>
        </div>
      )}

      {list && list.items.length === 0 && (
        <EmptyState icon={<ListChecks />} title="Sin planes" description={EMPTY_TEXT[filter]} />
      )}

      {list && list.items.length > 0 && (
        <>
          <Table aria-busy={busy} className={busy ? "opacity-60" : undefined}>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead>Skill</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Pasos</TableHead>
                <TableHead>Consumo</TableHead>
                <TableHead>Fecha</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.items.map((p) => (
                <PlanRow
                  key={p.id}
                  plan={p}
                  onOpen={(id) => {
                    setOpened(id)
                    setDialogOpen(true)
                  }}
                />
              ))}
            </TableBody>
          </Table>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {from}-{to} de {total}
            </span>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PLANS_PAGE_SIZE))}>
                Anterior
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={to >= total} onClick={() => setOffset(offset + PLANS_PAGE_SIZE)}>
                Siguiente
              </Button>
            </div>
          </div>
        </>
      )}

      {opened && <PlanGraphDialog planId={opened} open={dialogOpen} onOpenChange={setDialogOpen} />}
    </div>
  )
}
