"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { resolveSendAttempt } from "@/server-actions/communications"

// «Salió» / «No salió» sobre un intento de envío de resultado desconocido
// (cola o envío directo). 409 «sí salió» se avisa; 503 «Gmail no responde» es error.
export function UnknownOutcomeButtons({
  attemptId,
  onResolved,
}: {
  attemptId: string
  onResolved?: () => void
}) {
  const [isPending, startTransition] = useTransition()

  function resolve(outcome: "SENT" | "NOT_SENT") {
    startTransition(async () => {
      const res = await resolveSendAttempt(attemptId, outcome)
      if (res.actuallySent) {
        toast.warning(res.error ?? "El correo sí salió")
        onResolved?.()
      } else if (res.error) toast.error(res.error)
      else {
        toast.success(outcome === "SENT" ? "Marcado como enviado" : "Marcado como no enviado")
        onResolved?.()
      }
    })
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={isPending} onClick={() => resolve("SENT")}>
        Salió
      </Button>
      <Button size="sm" variant="outline" disabled={isPending} onClick={() => resolve("NOT_SENT")}>
        No salió
      </Button>
    </div>
  )
}
