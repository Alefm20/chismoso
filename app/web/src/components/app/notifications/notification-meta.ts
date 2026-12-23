import type { AppNotification } from "@/lib/api/autonomy-types"

// Ancla de la cola de envíos en Comunicaciones.
export const SEND_QUEUE_HREF = "/communications#cola-de-envios"
export const APPROVALS_HREF = "/agent?tab=approvals"
// Donde se revierte una baja automática.
export const DO_NOT_CONTACT_HREF = "/settings?tab=send"
// Propuestas de entrevista detectadas en el correo (B5).
export const INTERVIEW_PROPOSALS_HREF = "/interviews?panel=detected"

// A dónde lleva una notificación. La API puede traer su propio `link`, pero
// algunos avisos deben llevar siempre a la sección donde se actúa:
// - el aviso de sugerencias de un run → Aprobaciones pendientes (AC11);
// - baja automática → Configuración › Envíos y no contactar (revertir);
// - el resto de SEND_QUEUE → la cola de envíos.
export function notificationHref(n: Pick<AppNotification, "kind" | "link" | "entityType">): string | null {
  if (n.kind === "APPROVAL_PENDING" && n.entityType === "AgentRun") return APPROVALS_HREF
  if (n.kind === "SEND_QUEUE") return n.entityType === "MailContact" ? DO_NOT_CONTACT_HREF : (n.link ?? SEND_QUEUE_HREF)
  if (n.kind === "INTERVIEW" && n.entityType === "InterviewProposal") return INTERVIEW_PROPOSALS_HREF
  return n.link
}

export const KIND_LABEL: Record<AppNotification["kind"], string> = {
  APPROVAL_PENDING: "Aprobación pendiente",
  PROPOSAL_PENDING: "Propuesta pendiente",
  RUN_FAILED: "Ejecución fallida",
  BUDGET_EXHAUSTED: "Presupuesto agotado",
  GOAL_COMPLETED: "Objetivo completado",
  KILL_SWITCH: "Parada de emergencia",
  SEND_QUEUE: "Cola de envíos",
  INTERVIEW: "Entrevista",
}
