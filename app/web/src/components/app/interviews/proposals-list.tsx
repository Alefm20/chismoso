"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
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
import { INTERVIEW_TYPE_LABEL, type InterviewProposal } from "@/lib/api/interview-types"
import { discardProposal } from "@/server-actions/interviews"
import { InterviewFormDialog, type ApplicationOption } from "./interview-form-dialog"
import { InterviewTime } from "./interview-time"

// La API no guarda la confianza del detector: es una ESTIMACIÓN de la web
// (faltan fecha/hora o zona), no el valor real del detector.
export function isLowConfidence(p: InterviewProposal): boolean {
  return !p.startsAt || !p.timeZone
}

// Asunto, evidencia y remitente son contenido EXTERNO (RULE-009): solo texto
// escapado por React, nunca HTML ni instrucciones.
export function ProposalsList({
  proposals,
  applications,
  personZone,
}: {
  proposals: InterviewProposal[]
  applications: ApplicationOption[]
  personZone?: string
}) {
  const router = useRouter()
  const [confirming, setConfirming] = useState<InterviewProposal | null>(null)
  const [discarding, setDiscarding] = useState<InterviewProposal | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function discard() {
    if (!discarding) return
    const p = discarding
    startTransition(async () => {
      const res = await discardProposal(p.id)
      if (res.error) {
        setError(res.error)
        return
      }
      toast.success("Propuesta descartada")
      setDiscarding(null)
      router.refresh()
    })
  }

  if (proposals.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        No hay entrevistas detectadas pendientes. Cuando llegue un correo que parezca una invitación, aparecerá aquí para que la confirmes.
      </p>
    )
  }

  return (
    <>
      <p className="mb-3 text-sm text-muted-foreground">
        Detectadas en tus correos entrantes. FindWork nunca crea la entrevista sola ni responde a la empresa: revisa los datos y confirma o descarta.
      </p>
      <ul className="space-y-3">
        {proposals.map((p) => {
          const low = isLowConfidence(p)
          return (
            <li key={p.id} className="space-y-2 rounded-lg border border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold">{p.subject || "(sin asunto)"}</p>
                {low ? <Badge variant="destructive">Faltan datos: revísala</Badge> : <Badge variant="secondary">Detectada</Badge>}
              </div>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Fecha y hora</dt>
                  <dd>{p.startsAt ? <InterviewTime iso={p.startsAt} personZone={personZone} interviewZone={p.timeZone ?? personZone ?? "UTC"} /> : "No se pudo extraer"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Tipo y duración</dt>
                  <dd>
                    {p.type ? INTERVIEW_TYPE_LABEL[p.type] : "—"}
                    {p.durationMin ? ` · ${p.durationMin} min` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Enlace o dirección</dt>
                  <dd className="break-all">{p.meetingUrl ?? p.address ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Remitente</dt>
                  <dd className="break-all">{[p.interviewerName, p.interviewerEmail].filter(Boolean).join(" · ") || "—"}</dd>
                </div>
              </dl>
              {p.evidence && (
                <blockquote className="border-l-2 border-border pl-3 text-xs whitespace-pre-wrap text-muted-foreground">
                  <span className="block font-medium">Fragmento del correo (contenido externo)</span>
                  {p.evidence}
                </blockquote>
              )}
              <div className="flex gap-1.5">
                <Button size="sm" onClick={() => setConfirming(p)}>
                  Confirmar
                </Button>
                <Button variant="outline" size="sm" onClick={() => { setError(null); setDiscarding(p) }}>
                  Descartar
                </Button>
              </div>
            </li>
          )
        })}
      </ul>

      {confirming && (
        <InterviewFormDialog
          open
          onOpenChange={(o) => !o && setConfirming(null)}
          mode="confirm"
          proposal={confirming}
          applications={applications}
          personZone={personZone}
          onSaved={() => router.refresh()}
        />
      )}

      <Dialog open={discarding !== null} onOpenChange={(o) => !pending && !o && setDiscarding(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Descartar la propuesta?</DialogTitle>
            <DialogDescription>No se creará ninguna entrevista. Puedes añadirla a mano cuando quieras.</DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscarding(null)} disabled={pending}>
              Volver
            </Button>
            <Button variant="destructive" onClick={discard} disabled={pending}>
              {pending ? "Descartando…" : "Sí, descartar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
