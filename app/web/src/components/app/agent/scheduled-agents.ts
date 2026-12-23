import { SCHEDULED_KINDS, type AgentGoal, type AgentSchedule, type ScheduledKind } from "@/lib/api/autonomy-types"
import type { Permission } from "@/lib/session/permission-keys"

type AgentType = {
  label: string
  /** Qué hace, para elegirlo. */
  detail: string
  /** Lo que tiene que poder ver quien lo crea: el agente trabaja con sus permisos. */
  needs: readonly Permission[]
  schedule: AgentSchedule
  /** Pasos por vez, si no le bastan los de DEFAULT_BUDGET. */
  maxTurns?: number
}

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]
// Los mismos tipos, permisos y horarios que AGENT_TYPES en app/api (goals/scheduled-agents.ts).
export const AGENT_TYPES: Record<ScheduledKind, AgentType> = {
  VIGILAR_PRECIOS: {
    label: "Vigilar precios",
    detail: "Mira qué precios cambió la competencia y destaca los que importan.",
    needs: ["ofertas.ver", "competidores.ver"],
    schedule: { hour: 9, weekdays: EVERY_DAY },
  },
  INFORME_SEMANAL: { label: "Informe semanal", detail: "Prepara un informe de cómo va el mercado.", needs: ["estudio.ver", "ofertas.ver"], schedule: { hour: 8, weekdays: [1] } },
  REPARAR_CANALES: {
    label: "Reparar canales",
    detail: "Revisa las webs que no se leen bien y propone cómo arreglarlas.",
    needs: ["canales.ver", "canales.gestionar", "estrategias.ver", "ejecuciones.ver"],
    schedule: { hour: 10, weekdays: EVERY_DAY },
    maxTurns: 35,
  },
}
export const DEFAULT_BUDGET = { maxTurns: 15, tokensPerDay: 100_000 }
export const DEFAULT_MIN_CHANGE_PCT = 5

export const isScheduledKind = (kind: AgentGoal["kind"]): kind is ScheduledKind => (SCHEDULED_KINDS as readonly string[]).includes(kind)

export const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"] as const

/** «lunes, viernes a las 08:00 (hora de Cuba)». */
export function scheduleText({ hour, weekdays }: AgentSchedule): string {
  const days = weekdays.length === 7 ? "todos los días" : weekdays.map((d) => WEEKDAYS[d - 1]).join(", ")
  return `${days} a las ${String(hour).padStart(2, "0")}:00 (hora de Cuba)`
}

/** Los tipos que esta persona puede crear, y los que no por falta de permisos. */
export function typesFor(can: (permission: Permission) => boolean) {
  const allowed = SCHEDULED_KINDS.filter((k) => AGENT_TYPES[k].needs.every(can))
  return { allowed, denied: SCHEDULED_KINDS.filter((k) => !allowed.includes(k)) }
}
