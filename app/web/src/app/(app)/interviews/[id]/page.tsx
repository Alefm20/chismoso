import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type { Application } from "@/lib/api/application-types"
import type { Interview, InterviewPrep } from "@/lib/api/interview-types"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { InterviewDetail } from "@/components/app/interviews/interview-detail"
import { applicationOptions } from "@/components/app/interviews/application-options"
import { isUuid } from "@/server-actions/validation"

// Ruta dinámica: el culpable del error de build es AssistantProvider
// (components/assistant/state/assistant-provider.tsx), que envuelve a todos los
// hijos y lee usePathname(); envolverlo en Suspense suspendería toda la página y
// queda fuera del alcance de B5. Se permite la ruta bloqueante.
export const instant = false

async function DetailData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return <p role="alert" className="text-sm text-destructive">Identificador de entrevista no válido.</p>
  try {
    const [interview, applications, settings, prep] = await Promise.all([
      unwrap<Interview>(await api.GET("/interviews/{id}", { params: { path: { id } } })),
      unwrap<Application[]>(await api.GET("/applications")),
      api.GET("/system-settings").then((r) => (r.data as SystemSettings | undefined) ?? null, () => null),
      api.GET("/interviews/{id}/prep", { params: { path: { id } } }).then(
        (r) => ({ prep: r.data as InterviewPrep | undefined ?? null, error: r.error ? "error de la API" : null }),
        (e: unknown) => ({ prep: null, error: e instanceof Error ? e.message : "Error inesperado" }),
      ),
    ])
    return (
      <InterviewDetail
        interview={interview}
        prep={prep.prep}
        prepError={prep.error}
        applications={applicationOptions(applications)}
        personZone={settings?.sendLimits?.timezone}
      />
    )
  } catch (err) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No se pudo cargar la entrevista: {err instanceof Error ? err.message : "Error inesperado"}
      </p>
    )
  }
}

export default function InterviewDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <RevealGroup className="space-y-6">
      <h1 className="text-2xl font-bold">Entrevista</h1>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <DetailData params={params} />
      </Suspense>
    </RevealGroup>
  )
}
