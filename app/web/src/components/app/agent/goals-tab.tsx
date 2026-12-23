"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { CalendarClockIcon } from "lucide-react"
import { toast } from "sonner"
import { CUBA } from "@/components/app/market/market-utils"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { EmptyState } from "@/components/ui/empty-state"
import { formatZonedDateTime } from "@/lib/date"
import type { AgentGoal, AgentGoalStatus } from "@/lib/api/autonomy-types"
import { pauseGoal, resumeGoal, stopGoal } from "@/server-actions/agent-goals"
import { GoalForm } from "./goal-form"
import { runStatusLabel } from "./runs-tab"
import { ScheduledAgentDialog } from "./scheduled-agent-dialog"
import { AGENT_TYPES, isScheduledKind, scheduleText } from "./scheduled-agents"

const statusLabel: Record<AgentGoalStatus, string> = {
  ACTIVE: "Activo",
  PAUSED: "Pausado",
  STOPPED: "Detenido",
  COMPLETED: "Completado",
}

const when = (iso: string) => (Date.parse(iso) <= Date.now() ? "en unos minutos" : formatZonedDateTime(iso, CUBA))

/** Qué hace, cuándo y en nombre de quién; si está en pausa por el sistema, por qué. */
function ScheduledInfo({ goal }: { goal: AgentGoal }) {
  if (!isScheduledKind(goal.kind)) return null
  const { lastRun, createdBy, pausedReason, nextRunAt, schedule, params } = goal
  const lastAt = lastRun && (lastRun.finishedAt ?? lastRun.startedAt)
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      <p>
        {AGENT_TYPES[goal.kind].label}
        {schedule && ` · ${scheduleText(schedule)}`}
        {params?.minChangePct && ` · cambios del ${params.minChangePct} % o más`}
      </p>
      {goal.status === "PAUSED" && pausedReason && <p className="text-amber-700 dark:text-amber-300">En pausa porque {pausedReason}.</p>}
      {nextRunAt && <p>Próxima vez: {when(nextRunAt)}</p>}
      {lastRun && (
        <p>
          Última vez:{" "}
          <Link href={`/agent?tab=runs&run=${lastRun.id}`} className="underline underline-offset-4">
            {lastAt ? formatZonedDateTime(lastAt, CUBA) : lastRun.window}
          </Link>
          , {runStatusLabel[lastRun.status].toLowerCase()}
        </p>
      )}
      {createdBy && <p>Trabaja con los permisos de {createdBy.name ?? "quien lo creó"}.</p>}
    </div>
  )
}

function GoalRow({ goal }: { goal: AgentGoal }) {
  const [pending, startTransition] = useTransition()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const manages = usePermissions().can("ia.configurar")
  const scheduled = isScheduledKind(goal.kind)
  const noun = scheduled ? "Agente" : "Objetivo"

  function act(fn: (id: string) => Promise<{ error: string | null }>, ok: string) {
    startTransition(async () => {
      const res = await fn(goal.id)
      if (res.error) toast.error(res.error)
      else toast.success(ok)
    })
  }

  const canPause = manages && goal.status === "ACTIVE"
  const canResume = manages && goal.status === "PAUSED"
  const canStop = manages && (goal.status === "ACTIVE" || goal.status === "PAUSED")
  const progress =
    goal.targetCount != null ? `${goal.progressCount}/${goal.targetCount}` : `${goal.progressCount}`

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <p className="text-sm font-medium break-words">{goal.title}</p>
        {scheduled ? <ScheduledInfo goal={goal} /> : <p className="text-xs text-muted-foreground">Avance: {progress}</p>}
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={goal.status === "ACTIVE" ? "default" : "outline"}>{statusLabel[goal.status]}</Badge>
        {canPause && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => act(pauseGoal, `${noun} pausado`)}>
            Pausar
          </Button>
        )}
        {canResume && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => act(resumeGoal, `${noun} reanudado`)}>
            Reanudar
          </Button>
        )}
        {canStop && (
          <Button size="sm" variant="destructive" disabled={pending} onClick={() => setConfirmOpen(true)}>
            Detener
          </Button>
        )}
      </div>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>¿Detener «{goal.title}»?</DialogTitle>
            <DialogDescription>
              Dejará de trabajar y no se podrá reanudar. Lo que ya hizo se conserva.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false)
                act(stopGoal, `${noun} detenido`)
              }}
            >
              Confirmar detener
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  )
}

export function GoalsTab({ goals }: { goals: AgentGoal[] }) {
  const manages = usePermissions().can("ia.configurar")
  const agents = goals.filter((g) => isScheduledKind(g.kind))
  const free = goals.filter((g) => !isScheduledKind(g.kind))
  return (
    <div className="space-y-8">
      <section aria-labelledby="agents-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-2xl">
            <h2 id="agents-title" className="text-base font-semibold">
              Agentes programados
            </h2>
            <p className="text-sm text-muted-foreground">Trabajan solos a su hora y dejan sugerencias y propuestas: no aprueban ni cambian nada por su cuenta.</p>
          </div>
          {manages && <ScheduledAgentDialog />}
        </div>
        {agents.length === 0 ? (
          <EmptyState
            icon={<CalendarClockIcon />}
            title="Todavía no hay agentes programados"
            description={manages ? "Crea uno para vigilar precios, preparar el informe semanal o revisar las webs que no se leen." : "Los crea quien puede configurar la IA."}
          />
        ) : (
          <ul className="space-y-2" aria-label="Agentes programados">
            {agents.map((g) => (
              <GoalRow key={g.id} goal={g} />
            ))}
          </ul>
        )}
      </section>

      {(manages || free.length > 0) && (
        <section aria-labelledby="goals-title" className="space-y-3">
          <div>
            <h2 id="goals-title" className="text-base font-semibold">
              Objetivos libres
            </h2>
            <p className="text-sm text-muted-foreground">Sin horario: el agente les dedica un rato cada 4 horas.</p>
          </div>
          {free.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aún no hay objetivos.</p>
          ) : (
            <ul className="space-y-2" aria-label="Objetivos">
              {free.map((g) => (
                <GoalRow key={g.id} goal={g} />
              ))}
            </ul>
          )}
          {manages && <GoalForm />}
        </section>
      )}
    </div>
  )
}
