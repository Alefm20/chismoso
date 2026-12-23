import { actorName } from "@/lib/format/actor"
import { canOpen } from "@/components/app/nav/nav.config"
import type { Permission } from "@/lib/session/permission-keys"
import type { Summary, SummaryActivityItem } from "@/lib/api/summary-types"

interface AttentionConfig {
  text: (n: number) => string
  href: string
  cta: string
  /** Permiso para resolverlo. Quien lo tiene lo ve en «Espera tu decisión»; sin él, es para estar al tanto. */
  decides?: Permission
  /** Cómo se dice a quien no puede decidirlo. */
  waiting?: (n: number) => string
}

// Claves de `attention` en GET /summary.
const ATTENTION_CONFIG: Record<string, AttentionConfig> = {
  pending_plans: {
    text: (n) => (n === 1 ? "1 plan espera tu aprobación" : `${n} planes esperan tu aprobación`),
    waiting: (n) => (n === 1 ? "1 plan espera a quien aprueba" : `${n} planes esperan a quien aprueba`),
    href: "/agent?tab=planes",
    cta: "Revisar",
    decides: "ia.aprobar",
  },
  plans_attention: {
    text: (n) => (n === 1 ? "1 plan necesita tu atención" : `${n} planes necesitan tu atención`),
    href: "/agent?tab=planes",
    cta: "Ver planes",
    decides: "ia.usar",
  },
  pending_proposals: {
    text: (n) => (n === 1 ? "1 acción espera tu confirmación" : `${n} acciones esperan tu confirmación`),
    waiting: (n) => (n === 1 ? "1 acción que pediste espera a quien aprueba" : `${n} acciones que pediste esperan a quien aprueba`),
    href: "/agent?tab=approvals",
    cta: "Revisar",
    decides: "ia.aprobar",
  },
  pending_recipes: {
    text: (n) => (n === 1 ? "1 web espera que apruebes cómo se lee" : `${n} webs esperan que apruebes cómo se leen`),
    waiting: (n) => (n === 1 ? "1 web espera a quien aprueba cómo se lee" : `${n} webs esperan a quien aprueba cómo se leen`),
    href: "/collection?state=pending",
    cta: "Revisar",
    decides: "estrategias.aprobar",
  },
  stale_rates: {
    text: (n) => (n === 1 ? "1 tasa de cambio está antigua" : `${n} tasas de cambio están antiguas`),
    href: "/rates",
    cta: "Registrar tasa",
    decides: "tasas.editar",
  },
  pending_matches: {
    text: (n) => (n === 1 ? "1 oferta espera que confirmes su producto" : `${n} ofertas esperan que confirmes su producto`),
    href: "/matching",
    cta: "Emparejar",
    decides: "ofertas.editar",
  },
  broken_channels: {
    text: (n) => (n === 1 ? "1 web no se puede leer" : `${n} webs no se pueden leer`),
    href: "/collection?health=ROTO&state=active",
    cta: "Ver recogida",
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

export interface AttentionEntry {
  key: string
  severity: Summary["attention"][number]["severity"]
  text: string
  /** Null si su rol no le deja abrir esa pantalla. */
  href: string | null
  cta: string
}

/** Lo que esta persona puede decidir, y lo que solo le conviene saber. */
export function splitAttention(attention: Summary["attention"], can: (permission: Permission) => boolean) {
  const decide: AttentionEntry[] = []
  const know: AttentionEntry[] = []
  for (const { key, count, severity } of attention) {
    const config = attentionConfig(key)
    const decides = config.decides !== undefined && can(config.decides)
    const text = config.decides && !decides && config.waiting ? config.waiting(count) : config.text(count)
    const entry = { key, severity, text, href: canOpen(config.href, can) ? config.href : null, cta: config.cta }
    ;(decides ? decide : know).push(entry)
  }
  return { decide, know }
}

/** «−3.8 %», «+12 %»; null si no se puede comparar. */
export function changeText(pct: number | null): string | null {
  if (pct === null) return null
  return `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}\u00a0%`
}

/** Quién lo hizo, para la persona `myId`. */
export function actorLabel(item: Pick<SummaryActivityItem, "actorType" | "actorId">, myId: string) {
  return actorName(item, myId)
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
