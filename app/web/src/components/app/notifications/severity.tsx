import { AlertTriangle, CalendarDays, Info, OctagonAlert, Send } from "lucide-react"
import type { AppNotification } from "@/lib/api/autonomy-types"
import { cn } from "@/lib/utils"

const SEVERITY = {
  INFO: { icon: Info, className: "text-sky-600 dark:text-sky-400", label: "Información" },
  WARNING: { icon: AlertTriangle, className: "text-amber-600 dark:text-amber-400", label: "Aviso" },
  CRITICAL: { icon: OctagonAlert, className: "text-destructive", label: "Crítico" },
} as const

export function SeverityIcon({
  severity,
  className,
}: {
  severity: AppNotification["severity"]
  className?: string
}) {
  const s = SEVERITY[severity] ?? SEVERITY.INFO
  const Icon = s.icon
  return <Icon role="img" aria-label={s.label} className={cn("size-4 shrink-0", s.className, className)} />
}

// Icono de una notificación: las de la cola de envíos llevan el suyo (con el
// color de su severidad); el resto, el icono de severidad.
export function NotificationIcon({
  notification,
  className,
}: {
  notification: Pick<AppNotification, "kind" | "severity">
  className?: string
}) {
  if (notification.kind === "INTERVIEW") {
    const s = SEVERITY[notification.severity] ?? SEVERITY.INFO
    return <CalendarDays role="img" aria-label="Entrevista" className={cn("size-4 shrink-0", s.className, className)} />
  }
  if (notification.kind !== "SEND_QUEUE") {
    return <SeverityIcon severity={notification.severity} className={className} />
  }
  const s = SEVERITY[notification.severity] ?? SEVERITY.INFO
  return <Send role="img" aria-label="Cola de envíos" className={cn("size-4 shrink-0", s.className, className)} />
}
