import { AlertTriangle, Info, OctagonAlert } from "lucide-react"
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
