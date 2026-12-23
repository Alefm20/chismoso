"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Download, ExternalLink, FileText } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "cn"
import { EmptyState } from "@/components/ui/empty-state"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  ARTIFACT_KIND_LABEL,
  ATTEMPT_STATUS_LABEL,
  CHANNEL_LABEL,
  canMarkPresented,
  safeOfferUrl,
  shortHash,
  type ApplicationArtifact,
  type SubmissionAttempt,
} from "@/lib/api/application-package-types"
import { markAttemptPresented } from "@/server-actions/applications"

const when = (iso: string) => new Date(iso).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })

// Documentos de la candidatura: cada versión con su hash y descarga (el proxy verifica el sha256).
export function ArtifactsList({ applicationId, artifacts }: { applicationId: string; artifacts: ApplicationArtifact[] }) {
  if (artifacts.length === 0) {
    return <EmptyState icon={<FileText />} title="Aún no hay documentos" description="El CV, la carta y las respuestas habituales aparecerán aquí, versionados." />
  }
  return (
    <ul className="divide-y rounded-lg border">
      {artifacts.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-sm">
          <span className="font-medium">{ARTIFACT_KIND_LABEL[a.kind]}</span>
          <Badge variant="outline">v{a.version}</Badge>
          <span className="font-mono text-xs text-muted-foreground" title={a.sha256}>
            sha256 {shortHash(a.sha256)}…
          </span>
          <span className="text-xs text-muted-foreground">{when(a.createdAt)}</span>
          {a.approvedAt && <Badge variant="secondary">Aprobado</Badge>}
          <a
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "ml-auto")}
            href={`/api/applications/${applicationId}/artifacts/${a.id}/file`}
            download
            aria-label={`Descargar ${ARTIFACT_KIND_LABEL[a.kind]} v${a.version}`}
          >
            <Download aria-hidden /> Descargar
          </a>
        </li>
      ))}
    </ul>
  )
}

const statusVariant = (s: SubmissionAttempt["status"]) =>
  s === "FAILED" ? "destructive" : s === "SENT" || s === "PRESENTED" || s === "CONFIRMED" ? "default" : "secondary"

// Intentos de presentación con su estado y la evidencia que los respalda.
export function AttemptsList({ attempts }: { attempts: SubmissionAttempt[] }) {
  if (attempts.length === 0) {
    return <EmptyState title="Aún no hay intentos" description="Cada correo enviado o formulario presentado quedará registrado con su evidencia." />
  }
  return (
    <ul className="divide-y rounded-lg border">
      {attempts.map((a) => (
        <li key={a.id} className="space-y-1 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{CHANNEL_LABEL[a.channel]}</span>
            <Badge variant={statusVariant(a.status)}>{ATTEMPT_STATUS_LABEL[a.status]}</Badge>
            <span className="text-xs text-muted-foreground">{when(a.updatedAt)}</span>
          </div>
          {a.gmailMessageId && <p className="text-xs text-muted-foreground">Evidencia · id de Gmail: <span className="font-mono">{a.gmailMessageId}</span></p>}
          {a.atsConfirmationMessageId && <p className="text-xs text-muted-foreground">Evidencia · confirmación del ATS: <span className="font-mono">{a.atsConfirmationMessageId}</span></p>}
          {a.status === "PRESENTED_UNVERIFIED" && <p className="text-xs text-muted-foreground">La presentó la persona; falta la confirmación del ATS en Gmail.</p>}
        </li>
      ))}
    </ul>
  )
}

const provenanceText = (p: Record<string, unknown> | null) => {
  if (!p) return null
  const v = p.source ?? p.origin ?? p.provenance
  return typeof v === "string" ? v : Object.keys(p).length ? JSON.stringify(p) : null
}

// Vía formulario: paquete listo para pegar (CV, carta, respuestas con procedencia), botón a la oferta
// y «Marcar presentada» (solo la persona presenta; sin confirmación del ATS queda «sin confirmación»).
export function FormPackage({
  applicationId,
  offerUrl,
  attempt,
  artifacts,
}: {
  applicationId: string
  offerUrl: string | null | undefined
  attempt: SubmissionAttempt | null
  artifacts: ApplicationArtifact[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [confirmation, setConfirmation] = useState("")
  const url = safeOfferUrl(offerUrl)
  const texts = artifacts.filter((a) => a.content && (a.kind === "COMMON_ANSWERS" || a.kind === "COVER_LETTER_TEXT"))

  // El paquete y «Marcar presentada» son solo del canal FORM; un intento por correo no los muestra.
  if (attempt && attempt.channel !== "FORM") return null
  if (!attempt) {
    return <EmptyState title="No hay paquete de formulario" description="Esta candidatura no tiene un intento por formulario preparado." />
  }

  const mark = () =>
    startTransition(async () => {
      const res = await markAttemptPresented(applicationId, attempt.id, confirmation.trim() || undefined)
      if (res.error) return void toast.error(res.error)
      toast.success("Marcada como presentada")
      router.refresh()
    })

  return (
    <div data-testid="form-package" className="space-y-4">
      {texts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay respuestas habituales ni carta guardadas para esta oferta.</p>
      ) : (
        <ul className="space-y-3">
          {texts.map((a) => (
            <li key={a.id} className="rounded-lg border p-3 text-sm">
              <p className="font-medium">
                {ARTIFACT_KIND_LABEL[a.kind]} <span className="text-xs font-normal text-muted-foreground">v{a.version}</span>
              </p>
              <pre className="mt-1 whitespace-pre-wrap font-sans text-sm">{a.content}</pre>
              <p className="mt-1 text-xs text-muted-foreground">Procedencia: {provenanceText(a.provenance) ?? "sin indicar"}</p>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {url && (
          <a className={buttonVariants({ variant: "outline" })} href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden /> Abrir la oferta
          </a>
        )}
      </div>

      {canMarkPresented(attempt) ? (
        <div className="space-y-2">
          <div className="max-w-sm space-y-1">
            <Label htmlFor="ats-confirmation">Id del correo de confirmación del ATS (opcional)</Label>
            <Input id="ats-confirmation" value={confirmation} maxLength={200} onChange={(e) => setConfirmation(e.target.value)} />
            <p className="text-xs text-muted-foreground">Sin él la candidatura queda «presentada, sin confirmación».</p>
          </div>
          <Button type="button" disabled={pending} onClick={mark}>
            Marcar presentada
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Estado: {ATTEMPT_STATUS_LABEL[attempt.status]}.</p>
      )}
    </div>
  )
}
