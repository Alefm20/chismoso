import type { SummaryActivityItem } from "@/lib/api/summary-types"

interface AttentionConfig {
  text: (n: number) => string
  href: string
  cta: string
}

const ATTENTION_CONFIG: Record<string, AttentionConfig> = {
  failed_tasks: {
    text: (n) => `${n} ${n === 1 ? "tarea fallida" : "tareas fallidas"} esta semana`,
    href: "/agent?tab=tasks",
    cta: "Ver tareas",
  },
}

// Un aviso que la web aún no conoce se muestra igual, para no esconder pendientes.
export function attentionConfig(key: string): AttentionConfig {
  return ATTENTION_CONFIG[key] ?? { text: (n) => `${key.replaceAll("_", " ")}: ${n}`, href: "/agent", cta: "Ver" }
}

const ACTOR_LABEL: Record<SummaryActivityItem["actorType"], string> = {
  PERSON: "Tú",
  AGENT: "El agente",
  SYSTEM: "El sistema",
}

export function actorLabel(item: Pick<SummaryActivityItem, "actorType">) {
  return ACTOR_LABEL[item.actorType]
}

// Lo que pasó, con su sujeto si lo hay. La acción se muestra tal cual, para no
// esconder actividad nueva.
export function describeActivity(item: SummaryActivityItem): string {
  return item.subject ? `${item.action}: ${item.subject}` : item.action
}

const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" })

export function relativeTime(iso: string, now: Date = new Date()): string {
  const diffSec = Math.round((new Date(iso).getTime() - now.getTime()) / 1000)
  const abs = Math.abs(diffSec)
  if (abs < 60) return "ahora mismo"
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute")
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour")
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), "day")
  return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })
}
