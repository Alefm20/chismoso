import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type { Application } from "@/lib/api/application-types"
import type { Interview, InterviewProposal } from "@/lib/api/interview-types"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { InterviewCalendar } from "@/components/app/interviews/interview-calendar"
import { applicationOptions } from "@/components/app/interviews/application-options"

// El estado (vista, fecha, evento, panel) vive en la URL y lo lee el componente cliente.
async function InterviewsData() {
  try {
    const [interviews, proposals, applications, settings] = await Promise.all([
      unwrap<Interview[]>(await api.GET("/interviews")),
      unwrap<InterviewProposal[]>(await api.GET("/interviews/proposals")),
      unwrap<Application[]>(await api.GET("/applications")),
      api.GET("/system-settings").then((r) => (r.data as SystemSettings | undefined) ?? null, () => null),
    ])
    return (
      <InterviewCalendar
        interviews={interviews}
        proposals={proposals.filter((p) => p.status === "PENDING")}
        applications={applicationOptions(applications)}
        personZone={settings?.sendLimits?.timezone}
      />
    )
  } catch (err) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No se pudieron cargar las entrevistas: {err instanceof Error ? err.message : "Error inesperado"}
      </p>
    )
  }
}

export default function InterviewsPage() {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Entrevistas</h1>
        <p className="text-sm text-muted-foreground">
          Tu agenda de entrevistas ligada a cada candidatura, con ficha de preparación, archivo de calendario y las que se detectan en tu correo.
        </p>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <InterviewsData />
      </Suspense>
    </RevealGroup>
  )
}
