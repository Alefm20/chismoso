// Cuánto hay que fiarse de un dato del mercado. Con palabra e icono: no depende del color.
import { CircleCheckIcon, CircleHelpIcon, MessageCircleWarningIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"

export type Confidence = "confirmed" | "rumor" | "doubtful"

const CONFIG = {
  confirmed: { label: "Confirmado", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", Icon: CircleCheckIcon },
  rumor: { label: "Rumor", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300", Icon: MessageCircleWarningIcon },
  doubtful: { label: "Dudoso", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300", Icon: CircleHelpIcon },
} as const

export function ConfidenceBadge({ level }: { level: Confidence }) {
  const { label, className, Icon } = CONFIG[level]
  return (
    <Badge variant="outline" className={`border-transparent ${className}`}>
      <Icon aria-hidden data-icon="inline-start" />
      {label}
    </Badge>
  )
}
