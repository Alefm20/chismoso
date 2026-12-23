"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type {
  AgentRunDetail,
  AgentRunStep,
  AgentRunStepKind,
  AgentRunStepStatus,
  AgentSuggestion,
  SuggestionStatus,
} from "@/lib/api/autonomy-types"
import { acceptLabel, SUGGESTION_STATUS_LABEL, suggestionStatusHint } from "@/lib/api/suggestion-labels"
import { decideSuggestion } from "@/server-actions/agent-goals"
import { runStatusLabel } from "./runs-tab"

const stepLabel: Record<AgentRunStepKind, string> = {
  check: "Comprobación",
  searches: "Búsquedas",
  collect: "Recogida",
  claude: "Claude",
  progress: "Avance",
}

const stepStatusLabel: Record<AgentRunStepStatus, string> = {
  PENDING: "Pendiente",
  RUNNING: "En curso",
  DONE: "Hecho",
  FAILED: "Fallido",
  SKIPPED: "Omitido",
}

function outputSummary(step: AgentRunStep): string | null {
  const out = step.output
  if (!out) return null
  if (typeof out.summary === "string") return out.summary
  const json = JSON.stringify(out)
  return json.length > 200 ? `${json.slice(0, 200)}…` : json
}

// Página existente donde la persona puede actuar sobre la sugerencia.
export function suggestionLink(refs: Record<string, string> | undefined) {
  if (!refs) return null
  if (refs.searchDefinitionId || refs.zone) return { href: "/search", label: "Ir al Centro de búsqueda" }
  if (refs.opportunityId) return { href: "/opportunities", label: "Ir a Oportunidades" }
  if (refs.companyTargetId || refs.companyId) return { href: "/companies", label: "Ir a Empresas" }
  return null
}

function SuggestionItem({ runId, index, suggestion }: { runId: string; index: number; suggestion: AgentSuggestion }) {
  // El estado lo manda la API (el de su propuesta si la hay): no se calcula aquí.
  const [status, setStatus] = useState<SuggestionStatus>(suggestion.status ?? "PENDING")
  const [pending, startTransition] = useTransition()
  const link = suggestionLink(suggestion.refs)
  const hint = suggestionStatusHint(status)

  function decide(next: "ACCEPTED" | "DISMISSED") {
    startTransition(async () => {
      const res = await decideSuggestion(runId, index, next)
      if (res.error) {
        toast.error(res.error)
        return
      }
      const applied = res.status ?? next
      setStatus(applied)
      if (applied === "FAILED") toast.error("La acción no pudo ejecutarse")
      else if (applied === "EXPIRED") toast.error("La propuesta caducó: la acción no se ejecutó")
      else toast.success(next === "ACCEPTED" ? "Sugerencia aceptada" : "Sugerencia descartada")
    })
  }

  return (
    <li className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{suggestion.title}</p>
          <p className="text-xs text-muted-foreground">{suggestion.reason}</p>
        </div>
        {status !== "PENDING" && (
          <Badge variant={status === "FAILED" || status === "EXPIRED" ? "destructive" : "outline"}>
            {SUGGESTION_STATUS_LABEL[status] ?? status}
          </Badge>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {status === "PENDING" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={pending} onClick={() => decide("ACCEPTED")}>
            {acceptLabel(suggestion)}
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => decide("DISMISSED")}>
            Descartar
          </Button>
          {suggestion.proposalId && (
            <Link
              href="/agent?tab=approvals"
              className="text-xs font-medium text-primary underline-offset-2 hover:underline"
            >
              Ver en Aprobaciones pendientes
            </Link>
          )}
        </div>
      )}
      {status === "ACCEPTED" && link && (
        <Link href={link.href} className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          {link.label}
        </Link>
      )}
    </li>
  )
}

export function RunDetail({ run }: { run: AgentRunDetail }) {
  const steps = [...run.steps].sort((a, b) => a.order - b.order)
  const claudeStep = steps.find((s) => s.kind === "claude")
  const suggestions = claudeStep?.output?.suggestions ?? []

  return (
    <section aria-labelledby="run-detail-title" className="space-y-4 rounded-lg border border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="run-detail-title" className="text-base font-semibold">
          Ejecución · {run.goal.title}
        </h2>
        <Badge variant={run.status === "FAILED" ? "destructive" : "outline"}>{runStatusLabel[run.status]}</Badge>
      </div>
      {run.error && <p className="text-sm text-destructive">Error: {run.error}</p>}

      <div>
        <h3 className="mb-1 text-sm font-medium">Resumen del agente</h3>
        <p className="text-sm text-muted-foreground">{run.summary ?? "Sin resumen."}</p>
      </div>

      <div>
        <h3 className="mb-1 text-sm font-medium">Pasos</h3>
        <ol className="space-y-2">
          {steps.map((s) => {
            const summary = outputSummary(s)
            return (
              <li key={s.id} className="rounded-md border border-border p-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{stepLabel[s.kind] ?? s.kind}</span>
                  <Badge variant={s.status === "FAILED" ? "destructive" : "outline"}>
                    {stepStatusLabel[s.status] ?? s.status}
                  </Badge>
                </div>
                {s.error && <p className="text-xs text-destructive">Error: {s.error}</p>}
                {summary && <p className="text-xs break-words text-muted-foreground">{summary}</p>}
              </li>
            )
          })}
        </ol>
      </div>

      <div>
        <h3 className="mb-1 text-sm font-medium">Sugerencias</h3>
        {suggestions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin sugerencias.</p>
        ) : (
          <ul className="space-y-2" aria-label="Sugerencias">
            {suggestions.map((sg, i) => (
              <SuggestionItem key={i} runId={run.id} index={i} suggestion={sg} />
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
