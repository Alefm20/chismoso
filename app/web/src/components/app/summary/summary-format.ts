import type { SummaryActivityItem } from "@/lib/api/summary-types"

interface AttentionConfig {
  text: (n: number) => string
  href: string
  cta: string
}

// Claves de `attention` en GET /summary.
const ATTENTION_CONFIG: Record<string, AttentionConfig> = {
  pending_plans: {
    text: (n) => (n === 1 ? "1 plan espera tu aprobación" : `${n} planes esperan tu aprobación`),
    href: "/agent?tab=planes",
    cta: "Revisar",
  },
  plans_attention: {
    text: (n) => (n === 1 ? "1 plan necesita tu atención" : `${n} planes necesitan tu atención`),
    href: "/agent?tab=planes",
    cta: "Ver planes",
  },
  pending_proposals: {
    text: (n) => (n === 1 ? "1 acción espera tu confirmación" : `${n} acciones esperan tu confirmación`),
    href: "/agent?tab=approvals",
    cta: "Revisar",
  },
  failed_tasks: {
    text: (n) => `${n} ${n === 1 ? "tarea fallida" : "tareas fallidas"} esta semana`,
    href: "/agent?tab=tasks",
    cta: "Ver tareas",
  },
  unread_notifications: {
    text: (n) => (n === 1 ? "1 aviso sin leer" : `${n} avisos sin leer`),
    href: "/notifications?filter=unread",
    cta: "Ver avisos",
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

// Códigos de `activity` en GET /summary (ACTIVITY_ACTIONS en app/api). Quién lo
// hizo se muestra aparte.
const ACTIVITY_TEXT: Record<string, string> = {
  "agent_plan.proposed": "Plan propuesto",
  "agent_plan.approved": "Plan aprobado",
  "agent_plan.rejected": "Plan rechazado",
  "agent_plan.started": "Plan en marcha",
  "agent_plan.done": "Plan terminado",
  "agent_plan.failed": "Plan fallido",
  "agent_plan.cancelled": "Plan cancelado",
  "agent_plan.needs_attention": "Plan que necesita tu atención",
  "agent_run.completed": "Ejecución completada",
  "agent_run.failed": "Ejecución fallida",
  "agent_goal.created": "Objetivo creado",
  "agent_goal.pause": "Objetivo pausado",
  "agent_goal.resume": "Objetivo reanudado",
  "agent_goal.stop": "Objetivo detenido",
  "assistant.proposal.created": "Acción propuesta",
  "assistant.proposal.confirmed": "Acción confirmada",
  "assistant.proposal.rejected": "Acción rechazada",
  "assistant.proposal.failed": "Acción que no se pudo hacer",
  "system_settings.updated": "Configuración del agente cambiada",
}

// Lo que pasó, con su sujeto si lo hay. Una acción sin texto se muestra tal cual,
// para no esconder actividad nueva.
export function describeActivity(item: SummaryActivityItem): string {
  const text = ACTIVITY_TEXT[item.action] ?? item.action
  return item.subject ? `${text}: ${item.subject}` : text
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
