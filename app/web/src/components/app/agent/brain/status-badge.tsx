import { cn } from "cn"
import type { KnowledgeStatus } from "@/lib/api/knowledge-types"
import { STATUS_LABELS, STATUS_STYLES } from "./labels"

export function StatusBadge({ status, className }: { status: KnowledgeStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-4xl px-2 text-xs font-medium whitespace-nowrap",
        STATUS_STYLES[status].badge,
        className,
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  )
}
