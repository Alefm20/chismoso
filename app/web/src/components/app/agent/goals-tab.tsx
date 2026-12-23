"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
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
import type { AgentGoal, AgentGoalStatus } from "@/lib/api/autonomy-types"
import { pauseGoal, resumeGoal, stopGoal } from "@/server-actions/agent-goals"
import { GoalForm, goalKindLabel, type SearchOption } from "./goal-form"

const statusLabel: Record<AgentGoalStatus, string> = {
  ACTIVE: "Activo",
  PAUSED: "Pausado",
  STOPPED: "Detenido",
  COMPLETED: "Completado",
}

function GoalRow({ goal }: { goal: AgentGoal }) {
  const [pending, startTransition] = useTransition()
  const [confirmOpen, setConfirmOpen] = useState(false)

  function act(fn: (id: string) => Promise<{ error: string | null }>, ok: string) {
    startTransition(async () => {
      const res = await fn(goal.id)
      if (res.error) toast.error(res.error)
      else toast.success(ok)
    })
  }

  const canPause = goal.status === "ACTIVE"
  const canResume = goal.status === "PAUSED"
  const canStop = goal.status === "ACTIVE" || goal.status === "PAUSED"
  const progress =
    goal.targetCount != null ? `${goal.progressCount}/${goal.targetCount}` : `${goal.progressCount}`

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
      <div>
        <p className="text-sm font-medium">{goal.title}</p>
        <p className="text-xs text-muted-foreground">
          {goalKindLabel[goal.kind]} · Avance: {progress}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Badge variant={goal.status === "ACTIVE" ? "default" : "outline"}>{statusLabel[goal.status]}</Badge>
        {canPause && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => act(pauseGoal, "Objetivo pausado")}>
            Pausar
          </Button>
        )}
        {canResume && (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => act(resumeGoal, "Objetivo reanudado")}>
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
            <DialogTitle>¿Detener el objetivo?</DialogTitle>
            <DialogDescription>
              «{goal.title}» dejará de ejecutarse y no se podrá reanudar.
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
                act(stopGoal, "Objetivo detenido")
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

export function GoalsTab({ goals, searches }: { goals: AgentGoal[]; searches: SearchOption[] }) {
  return (
    <div className="space-y-6">
      <GoalForm searches={searches} />
      {goals.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay objetivos.</p>
      ) : (
        <ul className="space-y-2" aria-label="Objetivos">
          {goals.map((g) => (
            <GoalRow key={g.id} goal={g} />
          ))}
        </ul>
      )}
    </div>
  )
}
