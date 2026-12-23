"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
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
  CommunicationEvent,
  DraftStatus,
  OutreachDraft,
} from "@/lib/api/communication-types"
import { findValidApproval } from "@/lib/api/communication-types"
import { formatSendTime, pendingAttemptId, queuedLabel, type QueuedSendView } from "@/lib/api/send-types"
import { UnknownOutcomeButtons } from "./unknown-outcome-buttons"
import {
  approveDraft,
  getDraftEvents,
  rejectApproval,
  reviseDraft,
  sendDraft,
} from "@/server-actions/communications"

const statusLabel: Record<DraftStatus, string> = {
  DRAFT: "Borrador",
  PENDING_APPROVAL: "Pendiente de aprobación",
  APPROVED: "Aprobado",
  REJECTED: "Rechazado",
  SUPERSEDED: "Sustituido",
}

const statusVariant: Record<DraftStatus, "default" | "secondary" | "destructive" | "outline"> = {
  DRAFT: "outline",
  PENDING_APPROVAL: "secondary",
  APPROVED: "default",
  REJECTED: "destructive",
  SUPERSEDED: "outline",
}

function targetLabel(draft: OutreachDraft) {
  if (draft.jobOpportunity) {
    return `${draft.jobOpportunity.title} · ${draft.jobOpportunity.company.name}`
  }
  if (draft.companyTarget) {
    return draft.companyTarget.company.name
  }
  return "—"
}

function DraftActions({
  draft,
  queued,
  timeZone,
}: {
  draft: OutreachDraft
  queued?: QueuedSendView
  timeZone: string
}) {
  const [isPending, startTransition] = useTransition()
  const validApproval = findValidApproval(draft)
  // 502 «resultado desconocido»: no hay fila en la cola; se resuelve aquí.
  const [attemptId, setAttemptId] = useState<string | null>(null)

  if (attemptId) {
    return (
      <div className="flex flex-col items-end gap-1">
        <p className="max-w-56 text-xs text-destructive">
          No sabemos si Gmail envió este correo. Mira en Enviados y dinos qué pasó.
        </p>
        <UnknownOutcomeButtons attemptId={attemptId} onResolved={() => setAttemptId(null)} />
      </div>
    )
  }

  // En cola ya no se envía a mano: sale solo a su hora o se cancela en la cola de envíos.
  if (queued) {
    return (
      <a href="#cola-de-envios" className="text-xs font-medium text-primary underline-offset-2 hover:underline">
        Ver en la cola
      </a>
    )
  }

  if (draft.status === "SUPERSEDED") {
    return <span className="text-xs text-muted-foreground">Sin acciones</span>
  }

  if (draft.status === "APPROVED" && validApproval) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
          Acciones
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            disabled={isPending}
            onClick={() =>
              startTransition(async () => {
                const result = await sendDraft(draft.id)
                if (result.attemptId) {
                  setAttemptId(result.attemptId)
                  toast.error(result.error ?? "No se sabe si el correo salió")
                } else if (result.error) toast.error(result.error)
                else if (result.queued) {
                  toast.info(
                    `Superó un límite: en cola, sale el ${formatSendTime(result.queued.queuedUntil, timeZone)}`,
                  )
                } else toast.success("Correo enviado")
              })
            }
          >
            Enviar
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={isPending}
            onClick={() =>
              startTransition(async () => {
                const result = await rejectApproval(validApproval.id)
                if (result.error) toast.error(result.error)
                else toast.success("Aprobación rechazada")
              })
            }
          >
            Rechazar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await approveDraft(draft.id)
          if (result.error) toast.error(result.error)
          else toast.success("Borrador aprobado")
        })
      }
    >
      Aprobar
    </Button>
  )
}

function ReviseForm({ draft }: { draft: OutreachDraft }) {
  const [subject, setSubject] = useState(draft.subject)
  const [body, setBody] = useState(draft.body)
  const [isPending, startTransition] = useTransition()
  const canEdit = draft.status !== "SUPERSEDED"

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="subject">Asunto</Label>
        <Textarea
          id="subject"
          value={subject}
          disabled={!canEdit}
          onChange={(e) => setSubject(e.target.value)}
          rows={1}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="body">Cuerpo</Label>
        <Textarea
          id="body"
          value={body}
          disabled={!canEdit}
          onChange={(e) => setBody(e.target.value)}
          rows={8}
        />
      </div>
      {canEdit && (
        <Button
          size="sm"
          disabled={isPending || (subject === draft.subject && body === draft.body)}
          onClick={() =>
            startTransition(async () => {
              const result = await reviseDraft(draft.id, subject, body)
              if (result.error) toast.error(result.error)
              else toast.success("Nueva versión creada")
            })
          }
        >
          {isPending ? "Guardando…" : "Guardar como nueva versión"}
        </Button>
      )}
    </div>
  )
}

function DraftDetailSheet({ draft }: { draft: OutreachDraft }) {
  // Eventos bajo demanda: solo se piden al abrir el detalle de este borrador.
  const [events, setEvents] = useState<CommunicationEvent[] | null>(null)
  const [eventsError, setEventsError] = useState<string | null>(null)
  const [resolved, setResolved] = useState(false)
  // Sigue disponible tras recargar: sale del historial del borrador.
  const attemptId = events && !resolved ? pendingAttemptId(events) : null

  async function loadEvents() {
    const result = await getDraftEvents(draft.id)
    if (result.error) setEventsError(result.error)
    else setEvents(result.data ?? [])
  }

  return (
    <Sheet
      onOpenChange={(open) => {
        if (open && events === null) void loadEvents()
      }}
    >
      <SheetTrigger render={<Button variant="ghost" size="sm" />}>Ver detalle</SheetTrigger>
      <SheetContent className="sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{draft.subject}</SheetTitle>
          <SheetDescription>
            Para {draft.recipientChannel.value} · versión {draft.version}
          </SheetDescription>
        </SheetHeader>

        {attemptId && (
          <div className="mx-4 space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <p className="text-sm text-destructive">
              Resultado desconocido: no sabemos si Gmail envió este correo y no se reintentará solo. Mira en Enviados
              de Gmail y dinos qué pasó.
            </p>
            <UnknownOutcomeButtons attemptId={attemptId} onResolved={() => setResolved(true)} />
          </div>
        )}

        <Tabs defaultValue="content" className="px-4">
          <TabsList>
            <TabsTrigger value="content">Contenido</TabsTrigger>
            <TabsTrigger value="history">
              Historial {events && events.length > 0 ? `(${events.length})` : ""}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="content">
            <ReviseForm draft={draft} />
          </TabsContent>

          <TabsContent value="history" className="space-y-2">
            {eventsError ? (
              <p role="alert" className="text-sm text-destructive">
                No se pudo cargar el historial: {eventsError}
              </p>
            ) : events === null ? (
              <p className="text-sm text-muted-foreground">Cargando historial…</p>
            ) : events.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin eventos todavía.</p>
            ) : (
              events.map((event) => (
                <div key={event.id} className="flex items-center justify-between text-sm">
                  <Badge variant="outline">{event.type}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {new Date(event.occurredAt).toLocaleString("es-ES")}
                  </span>
                </div>
              ))
            )}
          </TabsContent>
        </Tabs>

        <SheetFooter />
      </SheetContent>
    </Sheet>
  )
}

export function DraftsTable({
  drafts,
  emptyMessage = "Todavía no hay borradores.",
  queued = [],
  timeZone = "Europe/Madrid",
}: {
  drafts: OutreachDraft[]
  emptyMessage?: string
  // Envíos en cola (status QUEUED): el borrador pasa a «En cola · sale el …».
  queued?: QueuedSendView[]
  // Zona del horario laboral del destinatario, para mostrar la hora de salida.
  timeZone?: string
}) {
  const queuedByDraft = new Map(queued.filter((q) => q.status === "QUEUED").map((q) => [q.draftId, q]))
  if (drafts.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyMessage}</p>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Asunto</TableHead>
          <TableHead>Objetivo</TableHead>
          <TableHead>Destinatario</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead>Versión</TableHead>
          <TableHead className="text-right">Detalle</TableHead>
          <TableHead className="text-right">Acciones</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {drafts.map((draft) => {
          const inQueue = queuedByDraft.get(draft.id)
          return (
          <TableRow key={draft.id}>
            <TableCell className="max-w-56 truncate font-medium">{draft.subject}</TableCell>
            <TableCell className="max-w-56 truncate text-muted-foreground">
              {targetLabel(draft)}
            </TableCell>
            <TableCell>{draft.recipientChannel.value}</TableCell>
            <TableCell>
              {inQueue ? (
                <Badge variant="secondary">{queuedLabel(inQueue.notBefore, timeZone)}</Badge>
              ) : (
                <Badge variant={statusVariant[draft.status]}>{statusLabel[draft.status]}</Badge>
              )}
            </TableCell>
            <TableCell>v{draft.version}</TableCell>
            <TableCell className="text-right">
              <DraftDetailSheet draft={draft} />
            </TableCell>
            <TableCell className="text-right">
              <DraftActions draft={draft} queued={inQueue} timeZone={timeZone} />
            </TableCell>
          </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
