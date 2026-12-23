import type { CalendarEventStatus, CalendarTone } from "./types"

// Texto siempre `text-foreground` sobre un tinte suave: contraste AA en claro y
// oscuro. El tono se refuerza con borde izquierdo y punto (nunca solo color:
// el consumidor añade icono/texto).
export const toneClasses: Record<CalendarTone, { block: string; dot: string }> = {
  primary: { block: "border-l-primary bg-primary/15", dot: "bg-primary" },
  info: { block: "border-l-sky-600 bg-sky-500/15 dark:border-l-sky-400", dot: "bg-sky-600 dark:bg-sky-400" },
  success: {
    block: "border-l-emerald-600 bg-emerald-500/15 dark:border-l-emerald-400",
    dot: "bg-emerald-600 dark:bg-emerald-400",
  },
  warning: {
    block: "border-l-amber-600 bg-amber-500/20 dark:border-l-amber-400",
    dot: "bg-amber-600 dark:bg-amber-400",
  },
  neutral: { block: "border-l-muted-foreground bg-muted", dot: "bg-muted-foreground" },
}

export function statusClasses(status: CalendarEventStatus | undefined): string {
  if (status === "cancelled") return "line-through opacity-70"
  if (status === "muted") return "opacity-70"
  return ""
}
