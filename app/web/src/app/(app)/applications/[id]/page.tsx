import { Suspense } from "react"
import Link from "next/link"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { Application } from "@/lib/api/application-types"
import type { OutreachDraft } from "@/lib/api/communication-types"
import { findValidApproval } from "@/lib/api/communication-types"
import { currentChannel, emailSentAt, type ApplicationArtifact, type EmailPreview, type SentEmail, type SubmissionAttempt } from "@/lib/api/application-package-types"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { EmailPreviewPanel } from "@/components/app/applications/email-preview-panel"
import { ArtifactsList, AttemptsList, FormPackage } from "@/components/app/applications/application-package-sections"
import { isUuid } from "@/server-actions/validation"

// Ruta dinámica con params: mismo motivo que interviews/[id] (el provider del asistente lee
// usePathname y no puede suspenderse), así que se permite la ruta bloqueante.
export const instant = false

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Error inesperado")

// Cada bloque carga por separado: si uno falla, los demás se siguen viendo.
async function settle<T>(p: Promise<T>): Promise<{ data: T | null; error: string | null }> {
  try {
    return { data: await p, error: null }
  } catch (e) {
    return { data: null, error: errorText(e) }
  }
}

async function DetailData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return <p role="alert" className="text-sm text-destructive">Identificador de candidatura no válido.</p>

  let application: Application
  try {
    application = unwrap<Application>(await api.GET("/applications/{id}", { params: { path: { id } } }))
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return <p role="alert" className="text-sm text-destructive">La candidatura no existe.</p>
    return <p role="alert" className="text-sm text-destructive">No se pudo cargar la candidatura: {errorText(err)}</p>
  }

  const offerId = application.jobOpportunityId
  const [artifacts, attempts, drafts] = await Promise.all([
    settle(api.GET("/applications/{id}/artifacts", { params: { path: { id } } }).then((r) => unwrap<ApplicationArtifact[]>(r))),
    settle(api.GET("/applications/{id}/attempts", { params: { path: { id } } }).then((r) => unwrap<SubmissionAttempt[]>(r))),
    offerId
      ? settle(api.GET("/drafts", { params: { query: { targetType: "JOB_OPPORTUNITY", targetId: offerId } } }).then((r) => unwrap<OutreachDraft[]>(r)))
      : Promise.resolve({ data: [] as OutreachDraft[], error: null }),
  ])

  // El borrador vigente con plantilla (la versión más reciente que no está sustituida).
  const draft = [...(drafts.data ?? [])]
    .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
    .find((d) => d.templateKey && d.status !== "SUPERSEDED" && d.status !== "REJECTED") ?? null
  // S12: con la candidatura ya enviada se muestra el correo realmente enviado (solo lectura) y no se pide
  // vista previa de borradores nuevos.
  const sentAt = emailSentAt(attempts.data ?? [])
  const sentEmail =
    sentAt !== null
      ? await settle(api.GET("/applications/{id}/email-sent", { params: { path: { id } } }).then((r) => unwrap<SentEmail | { sent: false }>(r)))
      : { data: null, error: null }
  const sent = sentEmail.data && sentEmail.data.sent ? sentEmail.data : null
  const preview = draft && !sent
    ? await settle(api.GET("/drafts/{id}/email-preview", { params: { path: { id: draft.id } } }).then((r) => unwrap<EmailPreview>(r)))
    : { data: null, error: null }

  // El paquete de formulario solo si la candidatura va ahora por FORM (los intentos sustituidos no cuentan).
  const channel = currentChannel(attempts.data ?? [])
  const formAttempt = channel === "FORM" ? ((attempts.data ?? []).find((a) => a.channel === "FORM" && a.status !== "SUPERSEDED") ?? null) : null
  const label = application.jobOpportunity ? `${application.jobOpportunity.title} · ${application.jobOpportunity.company.name}` : (application.companyTarget?.company.name ?? "Candidatura")

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{label}</h2>
        <Badge variant="secondary">{application.stage}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Correo</CardTitle>
        </CardHeader>
        <CardContent>
          <EmailPreviewPanel
            applicationId={id}
            preview={preview.data}
            error={preview.error ?? drafts.error}
            recipient={draft?.recipientChannel.value ?? null}
            approved={draft ? Boolean(findValidApproval(draft)) : false}
            sentAt={sentAt}
            sentEmail={sent}
          />
        </CardContent>
      </Card>

      {channel !== "EMAIL" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Paquete para formulario</CardTitle>
          </CardHeader>
          <CardContent>
            {attempts.error ? (
              <p role="alert" className="text-sm text-destructive">No se pudieron cargar los intentos: {attempts.error}</p>
            ) : (
              <FormPackage applicationId={id} offerUrl={application.jobOpportunity?.originalUrl} attempt={formAttempt} artifacts={artifacts.data ?? []} />
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Documentos</CardTitle>
        </CardHeader>
        <CardContent>
          {artifacts.error ? (
            <p role="alert" className="text-sm text-destructive">No se pudieron cargar los documentos: {artifacts.error}</p>
          ) : (
            <ArtifactsList applicationId={id} artifacts={artifacts.data ?? []} />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Intentos y evidencia</CardTitle>
        </CardHeader>
        <CardContent>
          {attempts.error ? (
            <p role="alert" className="text-sm text-destructive">No se pudieron cargar los intentos: {attempts.error}</p>
          ) : (
            <AttemptsList attempts={attempts.data ?? []} />
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default function ApplicationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <Link href="/applications" className="text-sm text-muted-foreground hover:underline">
          ← Candidaturas
        </Link>
        <h1 className="text-2xl font-bold">Candidatura</h1>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <DetailData params={params} />
      </Suspense>
    </RevealGroup>
  )
}
