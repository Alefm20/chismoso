"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Mail, Paperclip } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { HtmlPreview } from "@/components/ui/html-preview"
import type { EmailPreview, SentEmail } from "@/lib/api/application-package-types"
import { shortHash } from "@/lib/api/application-package-types"
import { approveApplicationEmail, changeEmailTemplate, sendApplicationEmail } from "@/server-actions/applications"

// Vista previa exacta del correo de la candidatura (lo que verá quien lo reciba), con selector de
// plantilla. La persona aprueba aquí el contenido exacto: texto, plantilla@versión y PDF.
export function EmailPreviewPanel({
  applicationId,
  preview,
  error,
  recipient,
  approved,
  sentAt = null,
  sentEmail = null,
}: {
  applicationId: string
  preview: EmailPreview | null
  error?: string | null
  recipient: string | null
  approved: boolean
  // Cuándo salió el correo (intento EMAIL enviado); si lo hay, ya no se aprueba ni se envía.
  sentAt?: string | null
  // S12: el correo realmente enviado (solo lectura). Si lo hay, la candidatura no ofrece borrador nuevo.
  sentEmail?: SentEmail | null
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  if (sentEmail) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="default">Enviado</Badge>
          <span data-testid="sent-at" className="text-sm font-medium">
            Ya enviada el {new Date(sentEmail.sentAt).toLocaleString("es-ES", { dateStyle: "long", timeStyle: "short" })}
          </span>
        </div>
        <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
          <dt className="text-muted-foreground">Para</dt>
          <dd>{sentEmail.recipient ?? recipient ?? "—"}</dd>
          {sentEmail.subject && (
            <>
              <dt className="text-muted-foreground">Asunto</dt>
              <dd className="font-medium">{sentEmail.subject}</dd>
            </>
          )}
          {sentEmail.attachment && (
            <>
              <dt className="text-muted-foreground">Adjunto</dt>
              <dd className="flex flex-wrap items-center gap-1.5">
                <Paperclip aria-hidden className="size-3.5 text-muted-foreground" />
                <span>{sentEmail.attachment.filename}</span>
              </dd>
            </>
          )}
        </dl>
        {sentEmail.html && sentEmail.reconstructed ? (
          <HtmlPreview title="Correo enviado" html={sentEmail.html} />
        ) : sentEmail.text ? (
          <pre className="whitespace-pre-wrap rounded-md border p-3 text-sm">{sentEmail.text}</pre>
        ) : null}
        {!sentEmail.reconstructed && (
          <p role="status" className="text-xs text-muted-foreground">
            No se puede mostrar el diseño exacto enviado; este es el texto.
          </p>
        )}
        <p className="text-xs text-muted-foreground">Una candidatura por correo se envía una sola vez; cualquier mensaje posterior va como seguimiento.</p>
      </div>
    )
  }
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No se pudo cargar la vista previa del correo: {error}
      </p>
    )
  }
  if (!preview) {
    return (
      <EmptyState
        icon={<Mail />}
        title="Aún no hay correo preparado"
        description="Pídele al asistente que prepare la candidatura: elegirá la plantilla, adjuntará el CV y aquí verás el correo exacto."
      />
    )
  }

  const run = (action: () => Promise<{ error: string | null }>, ok: string) =>
    startTransition(async () => {
      const res = await action()
      if (res.error) return void toast.error(res.error)
      toast.success(ok)
      router.refresh()
    })

  return (
    <div className="space-y-4">
      <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
        <dt className="text-muted-foreground">Para</dt>
        <dd>{recipient ?? "—"}</dd>
        <dt className="text-muted-foreground">Asunto</dt>
        <dd className="font-medium">{preview.subject}</dd>
        {preview.attachment && (
          <>
            <dt className="text-muted-foreground">Adjunto</dt>
            <dd className="flex flex-wrap items-center gap-1.5">
              <Paperclip aria-hidden className="size-3.5 text-muted-foreground" />
              <span>{preview.attachment.filename}</span>
              <span className="text-xs text-muted-foreground">sha256 {shortHash(preview.attachment.sha256)}…</span>
            </dd>
          </>
        )}
      </dl>

      <div className="space-y-2">
        <p aria-hidden className="text-sm font-medium">
          Plantilla
        </p>
        <div role="group" aria-label="Plantilla del correo" className="flex flex-wrap gap-2">
          {preview.templates.map((t) => {
            const current = t.key === preview.templateKey
            return (
              <Button
                key={t.key}
                type="button"
                size="sm"
                variant={current ? "default" : "outline"}
                aria-pressed={current}
                disabled={pending || current || sentAt !== null}
                onClick={() => run(() => changeEmailTemplate(applicationId, preview.draftId, t.key), `Plantilla ${t.label}: aprobación pendiente de rehacer`)}
              >
                {t.label}
                {preview.suggested?.key === t.key && (
                  <Badge variant="secondary" className="ml-1">
                    Sugerida
                  </Badge>
                )}
              </Button>
            )
          })}
        </div>
        {preview.suggested && <p className="text-xs text-muted-foreground">Motivo del agente: {preview.suggested.reason}</p>}
        {sentAt === null && <p className="text-xs text-muted-foreground">Cambiar de plantilla crea una versión nueva del borrador: la aprobación se rehace.</p>}
      </div>

      <HtmlPreview title="Vista previa del correo" html={preview.html} />

      <div className="flex flex-wrap items-center gap-2">
        {sentAt !== null ? (
          <>
            <Badge variant="default">Enviado</Badge>
            <span data-testid="sent-at" className="text-sm text-muted-foreground">
              {new Date(sentAt).toLocaleString("es-ES", { dateStyle: "long", timeStyle: "short" })}
            </span>
          </>
        ) : approved ? (
          <>
            <Badge variant="default">Aprobado</Badge>
            <Button type="button" disabled={pending} onClick={() => run(() => sendApplicationEmail(applicationId, preview.draftId), "Correo enviado o en cola")}>
              Enviar
            </Button>
          </>
        ) : (
          <Button type="button" disabled={pending} onClick={() => run(() => approveApplicationEmail(applicationId, preview.draftId), "Correo aprobado")}>
            Aprobar este correo
          </Button>
        )}
        {sentAt === null && <span className="text-xs text-muted-foreground">Aprobar cubre el texto, la plantilla y el PDF exactos; si algo cambia, no sale.</span>}
      </div>
    </div>
  )
}
