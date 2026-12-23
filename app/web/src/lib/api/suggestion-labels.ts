import type { AgentSuggestion, SuggestionStatus } from "./autonomy-types"

// Con propuesta (proposalId), «Aceptar» la confirma y ejecuta su acción: el botón
// lo dice. Sin ella solo se registra la decisión.
export function acceptLabel(s: Pick<AgentSuggestion, "proposalId">): string {
  return s.proposalId ? "Aceptar y ejecutar" : "Aceptar"
}

export const SUGGESTION_STATUS_LABEL: Record<SuggestionStatus, string> = {
  PENDING: "Pendiente",
  ACCEPTED: "Aceptada",
  DISMISSED: "Descartada",
  EXPIRED: "Caducada",
  FAILED: "Falló",
}

export function suggestionStatusHint(status: SuggestionStatus): string | null {
  if (status === "EXPIRED") return "La propuesta caducó a las 24 h sin confirmarse; la acción no se ejecutó."
  if (status === "FAILED") return "La acción no pudo ejecutarse (el dato cambió o falló). Revisa el motivo en la auditoría."
  return null
}
