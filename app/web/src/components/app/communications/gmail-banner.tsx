"use client"

import { useActionState } from "react"
import { MailWarning } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { MailStatus } from "@/lib/api/mail-types"
import { connectGmail } from "@/server-actions/mail"

// Visible solo si Gmail no está conectado o la autorización caducó. El botón
// envía un formulario a una server action: la clave de cliente y la llamada a
// /mail/oauth/start se quedan en el servidor.
export function GmailBanner({ status }: { status: MailStatus }) {
  const [state, formAction, isPending] = useActionState(connectGmail, { error: null })

  if (status.connected) return null

  const title = status.expired
    ? `La autorización de Gmail${status.email ? ` (${status.email})` : ""} ha caducado`
    : "Gmail no está conectado"
  const description = !status.configured
    ? "La API no tiene configuradas las credenciales OAuth de Google (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI)."
    : status.expired
      ? "Vuelve a conectarla para seguir sincronizando y enviando correos."
      : "Conecta tu cuenta para ver aquí los correos con tus contactos."

  return (
    <section
      role="region"
      aria-label="Estado de Gmail"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100"
    >
      <MailWarning aria-hidden className="size-5 shrink-0" />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="font-medium">{title}</p>
        <p>{description}</p>
        {state.error && (
          <p role="alert" className="mt-1 text-destructive">
            No se pudo iniciar la conexión: {state.error}
          </p>
        )}
      </div>
      <form action={formAction}>
        <Button type="submit" size="sm" disabled={isPending || !status.configured}>
          {isPending ? "Redirigiendo…" : status.expired ? "Reconectar Gmail" : "Conectar Gmail"}
        </Button>
      </form>
    </section>
  )
}
