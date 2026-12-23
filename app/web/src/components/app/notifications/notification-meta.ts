import { relativeTime } from "@/components/app/summary/summary-format"
import type { AppNotification } from "@/lib/api/autonomy-types"

export const APPROVALS_HREF = "/agent?tab=approvals"

// A dónde lleva una notificación: el `link` de la API, salvo el aviso de
// sugerencias de un run y el de una propuesta por aprobar, que llevan a Aprobaciones pendientes (AC11).
export function notificationHref(n: Pick<AppNotification, "kind" | "link" | "entityType">): string | null {
  if (n.kind === "APPROVAL_PENDING" && n.entityType === "AgentRun") return APPROVALS_HREF
  if (n.kind === "PROPOSAL_PENDING" && n.link === "/agent") return APPROVALS_HREF
  return n.link
}

/** Cuándo pasó por última vez y, si se repitió, cuántas veces. */
export function notificationWhen(n: Pick<AppNotification, "count" | "lastAt" | "createdAt">, now?: Date): string {
  const last = relativeTime(n.lastAt ?? n.createdAt, now)
  return n.count > 1 ? `${n.count} veces, la última ${last}` : last
}

/** De qué trata, para reconocerlo sin leer el título. */
const KIND_LABEL: Record<AppNotification["kind"], string> = {
  APPROVAL_PENDING: "Aprobación pendiente",
  PROPOSAL_PENDING: "Propuesta pendiente",
  RUN_FAILED: "Ejecución fallida",
  BUDGET_EXHAUSTED: "Presupuesto agotado",
  GOAL_COMPLETED: "Objetivo completado",
  KILL_SWITCH: "Parada de emergencia",
  CHANNEL_BROKEN: "Web que no se puede leer",
  RECIPE_PENDING: "Falta aprobar cómo se lee",
  PRICE_CHANGED: "Cambio de precio",
  PASSWORD_RESET_REQUESTED: "Contraseña olvidada",
}
/** Un tipo de una API más nueva no se enseña en bruto. */
export const kindLabel = ({ kind, entityType }: { kind: string; entityType: string | null }): string =>
  kind === "RUN_FAILED" && entityType === "exchange_rate_series" ? "Tasa antigua" : ((KIND_LABEL as Record<string, string>)[kind] ?? "Aviso")
