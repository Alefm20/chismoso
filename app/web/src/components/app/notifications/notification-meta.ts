import type { AppNotification } from "@/lib/api/autonomy-types"

export const APPROVALS_HREF = "/agent?tab=approvals"

// A dónde lleva una notificación: el `link` de la API, salvo el aviso de
// sugerencias de un run y el de una propuesta por aprobar, que llevan a Aprobaciones pendientes (AC11).
export function notificationHref(n: Pick<AppNotification, "kind" | "link" | "entityType">): string | null {
  if (n.kind === "APPROVAL_PENDING" && n.entityType === "AgentRun") return APPROVALS_HREF
  if (n.kind === "PROPOSAL_PENDING" && n.link === "/agent") return APPROVALS_HREF
  return n.link
}

export const KIND_LABEL: Record<AppNotification["kind"], string> = {
  APPROVAL_PENDING: "Aprobación pendiente",
  PROPOSAL_PENDING: "Propuesta pendiente",
  RUN_FAILED: "Ejecución fallida",
  BUDGET_EXHAUSTED: "Presupuesto agotado",
  GOAL_COMPLETED: "Objetivo completado",
  KILL_SWITCH: "Parada de emergencia",
}
