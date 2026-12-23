import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type {
  Application,
  CommunicationEvent,
  FollowUpAction,
} from "@/lib/api/application-types"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { ApplicationsTable } from "@/components/app/applications/applications-table"
import type { Interview } from "@/lib/api/interview-types"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { RevealGroup } from "@/components/ui/reveal"

async function ApplicationsData() {
  const [applications, dueFollowUps, interviews, settings] = await Promise.all([
    unwrap<Application[]>(await api.GET("/applications")),
    unwrap<FollowUpAction[]>(await api.GET("/follow-ups/due")),
    // Si la agenda falla no rompe la página de candidaturas.
    api.GET("/interviews").then(
      (r) => (r.error ? null : ((r.data as Interview[] | undefined) ?? [])),
      () => null,
    ),
    api.GET("/system-settings").then((r) => (r.data as SystemSettings | undefined) ?? null, () => null),
  ])
  const interviewsByApplication = new Map<string, Interview[]>()
  for (const i of interviews ?? []) {
    interviewsByApplication.set(i.applicationId, [...(interviewsByApplication.get(i.applicationId) ?? []), i])
  }

  const [historyByApplication, followUpsByApplication] = await Promise.all([
    Promise.all(
      applications.map(async (a) => [
        a.id,
        unwrap<CommunicationEvent[]>(
          await api.GET("/applications/{id}/history", { params: { path: { id: a.id } } }),
        ),
      ] as const),
    ),
    Promise.all(
      applications.map(async (a) => [
        a.id,
        unwrap<FollowUpAction[]>(
          await api.GET("/applications/{applicationId}/follow-ups", {
            params: { path: { applicationId: a.id } },
          }),
        ),
      ] as const),
    ),
  ])

  return (
    <div className="space-y-6">
      {dueFollowUps.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">
              Seguimientos vencidos ({dueFollowUps.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-1.5">
            {dueFollowUps.map((followUp) => (
              <Badge key={followUp.id} variant="destructive">
                {new Date(followUp.dueDate).toLocaleDateString("es-ES")}
                {followUp.note ? ` · ${followUp.note}` : ""}
              </Badge>
            ))}
          </CardContent>
        </Card>
      )}

      <ApplicationsTable
        applications={applications}
        historyByApplicationId={new Map(historyByApplication)}
        followUpsByApplicationId={new Map(followUpsByApplication)}
        interviewsByApplicationId={interviewsByApplication}
        interviewsError={interviews === null}
        personZone={settings?.sendLimits?.timezone}
      />
    </div>
  )
}

export default function ApplicationsPage() {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Candidaturas</h1>
        <p className="text-sm text-muted-foreground">
          Pipeline de candidaturas con estados e historial de comunicaciones, y próximas
          acciones de seguimiento.
        </p>
      </div>

      <Suspense fallback={<Skeleton className="h-64 w-full" />}>
        <ApplicationsData />
      </Suspense>
    </RevealGroup>
  )
}
