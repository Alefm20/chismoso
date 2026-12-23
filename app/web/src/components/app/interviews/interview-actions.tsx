"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { interviewTitle, type Interview } from "@/lib/api/interview-types"
import { cancelInterview, markInterviewDone } from "@/server-actions/interviews"
import { InterviewFormDialog, type ApplicationOption } from "./interview-form-dialog"

type Confirm = "cancel" | "done" | null

// Editar / marcar hecha / cancelar. Cancelar y marcar hecha piden confirmación
// en un Dialog (nunca window.confirm).
export function InterviewActions({
  interview,
  applications,
  personZone,
}: {
  interview: Interview
  applications: ApplicationOption[]
  personZone?: string
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const scheduled = interview.status === "SCHEDULED"
  const name = interviewTitle(interview)

  function run() {
    const action = confirm
    if (!action) return
    startTransition(async () => {
      const res = action === "cancel" ? await cancelInterview(interview.id) : await markInterviewDone(interview.id)
      if (res.error) {
        setError(res.error)
        return
      }
      toast.success(action === "cancel" ? "Entrevista cancelada" : "Entrevista marcada como hecha")
      setConfirm(null)
      router.refresh()
    })
  }

  if (interview.status === "CANCELLED") return null

  return (
    <div className="flex flex-wrap gap-1.5">
      <Button variant="outline" size="sm" onClick={() => setEditing(true)} aria-label={`Editar entrevista de ${name}`}>
        Editar
      </Button>
      {scheduled && (
        <>
          <Button variant="outline" size="sm" onClick={() => { setError(null); setConfirm("done") }} aria-label={`Marcar como hecha la entrevista de ${name}`}>
            Marcar hecha
          </Button>
          <Button variant="outline" size="sm" onClick={() => { setError(null); setConfirm("cancel") }} aria-label={`Cancelar la entrevista de ${name}`}>
            Cancelar
          </Button>
        </>
      )}

      <InterviewFormDialog
        open={editing}
        onOpenChange={setEditing}
        mode="edit"
        interview={interview}
        applications={applications}
        personZone={personZone}
        onSaved={() => router.refresh()}
      />

      <Dialog open={confirm !== null} onOpenChange={(o) => !pending && !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm === "cancel" ? "¿Cancelar la entrevista?" : "¿Marcar la entrevista como hecha?"}</DialogTitle>
            <DialogDescription>
              {confirm === "cancel"
                ? `${name}: pasará a «Cancelada» en FindWork. No se avisa a la empresa; si quieres avisarla, prepara un borrador y apruébalo tú.`
                : `${name}: pasará a «Hecha» y solo podrás editar sus notas. Después podrás preparar el agradecimiento.`}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={pending}>
              Volver
            </Button>
            <Button variant={confirm === "cancel" ? "destructive" : "default"} onClick={run} disabled={pending}>
              {pending ? "Guardando…" : confirm === "cancel" ? "Sí, cancelar" : "Sí, marcar hecha"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
