import { cn } from "cn"
import { statusLabel, statusStyle } from "./labels"

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-4xl px-2 text-xs font-medium whitespace-nowrap",
        statusStyle(status).badge,
        className,
      )}
    >
      {statusLabel(status)}
    </span>
  )
}
