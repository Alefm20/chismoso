"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type {
  Application,
  ApplicationStage,
  CommunicationEvent,
  FollowUpAction,
} from "@/lib/api/application-types"
import type { Interview } from "@/lib/api/interview-types"
import { INTERVIEW_STATUS_LABEL } from "@/lib/api/interview-types"
import { InterviewFormDialog } from "@/components/app/interviews/interview-form-dialog"
import { InterviewTime } from "@/components/app/interviews/interview-time"
import { updateApplicationStage, updateFollowUpStatus } from "@/server-actions/applications"

const stageLabel: Record<ApplicationStage, string> = {
  PREPARING: "Preparando",
  SENT: "Enviada",
  IN_PROCESS: "En proceso",
  INTERVIEW: "Entrevista",
  OFFER: "Oferta",
  REJECTED: "Rechazada",
  NO_RESPONSE: "Sin respuesta",
  WITHDRAWN: "Retirada",
}

const stageVariant: Record<ApplicationStage, "default" | "secondary" | "destructive" | "outline"> = {
  PREPARING: "outline",
  SENT: "secondary",
  IN_PROCESS: "secondary",
  INTERVIEW: "default",
  OFFER: "default",
  REJECTED: "destructive",
  NO_RESPONSE: "destructive",
  WITHDRAWN: "outline",
}

function targetLabel(application: Application) {
  if (application.jobOpportunity) {
    return `${application.jobOpportunity.title} · ${application.jobOpportunity.company.name}`
  }
  if (application.companyTarget) {
    return application.companyTarget.company.name
  }
  return "—"
}

function StageSelect({ application }: { application: Application }) {
  const [isPending, startTransition] = useTransition()

  return (
    <Select
      value={application.stage}
      disabled={isPending}
      onValueChange={(value) =>
        startTransition(async () => {
          const result = await updateApplicationStage(application.id, value as ApplicationStage)
          if (result.error) toast.error(result.error)
          else toast.success("Etapa actualizada")
        })
      }
    >
      <SelectTrigger size="sm">
        <SelectValue>
          <Badge variant={stageVariant[application.stage]}>
            {stageLabel[application.stage]}
          </Badge>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {Object.entries(stageLabel).map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function FollowUpRow({ followUp }: { followUp: FollowUpAction }) {
  const [isPending, startTransition] = useTransition()

  if (followUp.status !== "PENDING") {
    return (
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">
          {new Date(followUp.dueDate).toLocaleDateString("es-ES")}
          {followUp.note ? ` · ${followUp.note}` : ""}
        </span>
        <Badge variant="outline">{followUp.status === "DONE" ? "Hecho" : "Omitido"}</Badge>
      </div>
    )
  }

  return (
    <div className="flex items-center justify-between text-sm">
      <span>
        {new Date(followUp.dueDate).toLocaleDateString("es-ES")}
        {followUp.note ? ` · ${followUp.note}` : ""}
      </span>
      <div className="flex gap-1.5">
        <Button
          variant="outline"
          size="xs"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              const result = await updateFollowUpStatus(followUp.id, "DONE")
              if (result.error) toast.error(result.error)
            })
          }
        >
          Hecho
        </Button>
        <Button
          variant="ghost"
          size="xs"
          disabled={isPending}
          onClick={() =>
            startTransition(async () => {
              const result = await updateFollowUpStatus(followUp.id, "SKIPPED")
              if (result.error) toast.error(result.error)
            })
          }
        >
          Omitir
        </Button>
      </div>
    </div>
  )
}

// Entrevistas de la candidatura (B5-S3 · AC3) y alta rápida ya ligada a ella.
function InterviewsBlock({
  application,
  interviews,
  personZone,
  error,
}: {
  application: Application
  interviews: Interview[]
  personZone?: string
  error?: boolean
}) {
  const router = useRouter()
  const [creating, setCreating] = useState(false)
  return (
    <section aria-label="Entrevistas" className="space-y-2 px-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Entrevistas {interviews.length > 0 ? `(${interviews.length})` : ""}</h3>
        <Button variant="outline" size="xs" onClick={() => setCreating(true)}>
          Nueva entrevista
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">No se pudo cargar la agenda.</p>
      ) : interviews.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin entrevistas todavía.</p>
      ) : (
        <ul className="space-y-1.5">
          {interviews.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
              <Link href={`/interviews/${i.id}`} className="hover:underline">
                <InterviewTime iso={i.startsAt} personZone={personZone} interviewZone={i.timeZone} />
              </Link>
              <Badge variant="outline">{INTERVIEW_STATUS_LABEL[i.status]}</Badge>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <InterviewFormDialog
          open
          onOpenChange={(o) => !o && setCreating(false)}
          mode="create"
          fixedApplicationId={application.id}
          applications={[{ id: application.id, label: targetLabel(application) }]}
          personZone={personZone}
          onSaved={() => router.refresh()}
        />
      )}
    </section>
  )
}

function ApplicationDetailSheet({
  application,
  history,
  followUps,
  interviews,
  personZone,
  interviewsError,
}: {
  application: Application
  history: CommunicationEvent[]
  followUps: FollowUpAction[]
  interviews: Interview[]
  personZone?: string
  interviewsError?: boolean
}) {
  return (
    <Sheet>
      <SheetTrigger render={<Button variant="outline" size="sm" />}>Ver detalle</SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{targetLabel(application)}</SheetTitle>
          <SheetDescription>
            Candidatura creada el{" "}
            {new Date(application.createdAt).toLocaleDateString("es-ES")}
          </SheetDescription>
        </SheetHeader>

        <InterviewsBlock application={application} interviews={interviews} personZone={personZone} error={interviewsError} />

        <Tabs defaultValue="history" className="px-4">
          <TabsList>
            <TabsTrigger value="history">
              Historial {history.length > 0 ? `(${history.length})` : ""}
            </TabsTrigger>
            <TabsTrigger value="follow-ups">
              Seguimientos {followUps.length > 0 ? `(${followUps.length})` : ""}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="history" className="space-y-2">
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin eventos de comunicación.</p>
            ) : (
              history.map((event) => (
                <div key={event.id} className="flex items-center justify-between text-sm">
                  <Badge variant="outline">{event.type}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {new Date(event.occurredAt).toLocaleString("es-ES")}
                  </span>
                </div>
              ))
            )}
          </TabsContent>

          <TabsContent value="follow-ups" className="space-y-2">
            {followUps.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin seguimientos programados.</p>
            ) : (
              followUps.map((followUp, i) => (
                <div key={followUp.id}>
                  {i > 0 && <Separator className="my-2" />}
                  <FollowUpRow followUp={followUp} />
                </div>
              ))
            )}
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  )
}

export function ApplicationsTable({
  applications,
  historyByApplicationId,
  followUpsByApplicationId,
  interviewsByApplicationId = new Map(),
  personZone,
  interviewsError,
}: {
  applications: Application[]
  historyByApplicationId: Map<string, CommunicationEvent[]>
  followUpsByApplicationId: Map<string, FollowUpAction[]>
  interviewsByApplicationId?: Map<string, Interview[]>
  personZone?: string
  interviewsError?: boolean
}) {
  if (applications.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no hay candidaturas.</p>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Vacante / Empresa</TableHead>
          <TableHead>Etapa</TableHead>
          <TableHead>Creada</TableHead>
          <TableHead className="text-right">Detalle</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {applications.map((application) => (
          <TableRow key={application.id}>
            <TableCell className="font-medium">
              {application.jobOpportunity ? (
                <Link href={`/applications/${application.id}`} className="hover:underline">
                  {targetLabel(application)}
                </Link>
              ) : (
                targetLabel(application)
              )}
            </TableCell>
            <TableCell>
              <StageSelect application={application} />
            </TableCell>
            <TableCell className="text-muted-foreground">
              {new Date(application.createdAt).toLocaleDateString("es-ES")}
            </TableCell>
            <TableCell className="text-right">
              <ApplicationDetailSheet
                application={application}
                history={historyByApplicationId.get(application.id) ?? []}
                followUps={followUpsByApplicationId.get(application.id) ?? []}
                interviews={interviewsByApplicationId.get(application.id) ?? []}
                personZone={personZone}
                interviewsError={interviewsError}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
