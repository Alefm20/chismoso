import Link from "next/link"
import { OctagonAlert } from "lucide-react"
import { formatDateTime } from "@/lib/api/send-types"

// AC14: con la parada de emergencia activa nada se envía ni se ejecuta. Aviso
// visible en las pantallas donde esa parada bloquea algo (envíos, confirmaciones).
export function KillSwitchBanner({
  active,
  since,
  timeZone,
}: {
  active: boolean
  since?: string | null
  // Zona de la persona (sendLimits.timezone): no la del servidor.
  timeZone?: string
}) {
  if (!active) return null
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
    >
      <OctagonAlert className="size-4 shrink-0" aria-hidden />
      <p className="flex-1">
        <strong>Parada de emergencia activa</strong>
        {since ? ` desde el ${formatDateTime(since, timeZone)}` : ""}. No se envía ningún correo, la cola
        de envíos está en pausa y no se confirman acciones con efectos hasta que la desactives.
      </p>
      <Link href="/settings?tab=kill-switch" className="font-medium underline underline-offset-2">
        Ir a Parada de emergencia
      </Link>
    </div>
  )
}
