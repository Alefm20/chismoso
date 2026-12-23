"use client"

import { useState, useTransition } from "react"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  formatSendTime,
  queueReasonText,
  type QueuedSendStatus,
  type QueuedSendView,
} from "@/lib/api/send-types"
import { cancelQueuedSend } from "@/server-actions/communications"
import { UnknownOutcomeButtons } from "./unknown-outcome-buttons"

const TAB_ORDER: { status: QueuedSendStatus; label: string; empty: string }[] = [
  { status: "QUEUED", label: "En cola", empty: "No hay envíos en cola." },
  { status: "UNKNOWN_OUTCOME", label: "Resultado desconocido", empty: "No hay envíos con resultado desconocido." },
  { status: "SENT", label: "Enviados", empty: "Todavía no ha salido nada desde la cola." },
  { status: "CANCELLED", label: "Cancelados", empty: "No hay envíos cancelados." },
]

function Row({ item, timeZone }: { item: QueuedSendView; timeZone: string }) {
  const [isPending, startTransition] = useTransition()
  const [confirmCancel, setConfirmCancel] = useState(false)

  function cancel() {
    startTransition(async () => {
      const res = await cancelQueuedSend(item.id)
      if (res.error) toast.error(res.error)
      else toast.success("Envío cancelado: no saldrá")
      setConfirmCancel(false)
    })
  }

  return (
    <li className="space-y-1 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{item.subject}</p>
          <p className="text-xs text-muted-foreground">Para {item.recipient}</p>
        </div>
        <div className="flex items-center gap-2">
          {item.status === "QUEUED" && (
            <>
              <Badge variant="secondary">Sale el {formatSendTime(item.notBefore, timeZone)}</Badge>
              <Button variant="outline" size="sm" disabled={isPending} onClick={() => setConfirmCancel(true)}>
                Cancelar envío
              </Button>
            </>
          )}
          {item.status === "SENT" && <Badge>Enviado</Badge>}
          {item.status === "CANCELLED" && <Badge variant="destructive">Cancelado</Badge>}
          {item.status === "UNKNOWN_OUTCOME" && <Badge variant="destructive">Resultado desconocido</Badge>}
        </div>
      </div>

      {item.status === "QUEUED" && (
        <p className="text-xs text-muted-foreground">
          En cola por: {queueReasonText(item.reason)}.
          {item.attempts > 0 ? ` Reintentos: ${item.attempts}.` : ""}
        </p>
      )}
      {item.status === "CANCELLED" && (
        <p className="text-xs text-muted-foreground">Motivo: {queueReasonText(item.cancelReason)}.</p>
      )}
      {item.lastError && item.status !== "SENT" && (
        <p className="text-xs break-words text-muted-foreground">Último error: {item.lastError}</p>
      )}

      {item.status === "UNKNOWN_OUTCOME" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            No sabemos si Gmail llegó a enviarlo y no se reintentará solo. Mira en Enviados de Gmail y dinos qué pasó.
          </p>
          {item.attemptId ? (
            <UnknownOutcomeButtons attemptId={item.attemptId} />
          ) : (
            <p className="text-xs text-destructive">No se encontró el intento a resolver; recarga la página.</p>
          )}
        </div>
      )}

      <Dialog open={confirmCancel} onOpenChange={(o) => !isPending && setConfirmCancel(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Cancelar este envío?</DialogTitle>
            <DialogDescription>
              «{item.subject}» no saldrá a {item.recipient}. Para enviarlo tendrás que aprobar el borrador de nuevo.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmCancel(false)} disabled={isPending}>
              Volver
            </Button>
            <Button variant="destructive" onClick={cancel} disabled={isPending}>
              {isPending ? "Cancelando…" : "Sí, cancelar envío"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  )
}

// REQ-095 AC5: lo que supera un límite no se pierde, queda aquí con su hora de salida.
export function SendQueuePanel({
  items,
  timeZone,
  killSwitch = false,
}: {
  items: QueuedSendView[]
  timeZone: string
  killSwitch?: boolean
}) {
  const count = (s: QueuedSendStatus) => items.filter((i) => i.status === s).length
  const defaultTab = count("UNKNOWN_OUTCOME") > 0 ? "UNKNOWN_OUTCOME" : "QUEUED"

  return (
    <section id="cola-de-envios" aria-labelledby="send-queue-title" className="space-y-3 rounded-lg border p-4">
      <div>
        <h2 id="send-queue-title" className="text-base font-semibold">
          Cola de envíos
        </h2>
        <p className="text-sm text-muted-foreground">
          Los correos que superan un límite diario o por dominio esperan aquí y salen en el horario laboral del
          destinatario ({timeZone}); se revalida todo justo antes de enviar.
          {killSwitch ? " Con la parada de emergencia activa la cola está en pausa." : ""}
        </p>
      </div>
      <Tabs defaultValue={defaultTab}>
        <TabsList>
          {TAB_ORDER.map((t) => (
            <TabsTrigger key={t.status} value={t.status}>
              {t.label} {count(t.status) > 0 ? `(${count(t.status)})` : ""}
            </TabsTrigger>
          ))}
        </TabsList>
        {TAB_ORDER.map((t) => {
          const rows = items.filter((i) => i.status === t.status)
          return (
            <TabsContent key={t.status} value={t.status}>
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.empty}</p>
              ) : (
                <ul className="space-y-2" aria-label={t.label}>
                  {rows.map((item) => (
                    <Row key={item.id} item={item} timeZone={timeZone} />
                  ))}
                </ul>
              )}
            </TabsContent>
          )
        })}
      </Tabs>
    </section>
  )
}
