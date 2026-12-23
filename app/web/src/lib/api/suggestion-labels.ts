import type { AgentSuggestion, SuggestionStatus, SuggestionType } from "./autonomy-types"

// Qué ejecuta «Aceptar» cuando la sugerencia lleva una propuesta (proposalId):
// el botón lo dice. Sin propuesta (runs antiguos o tipos sin acción interna),
// aceptar solo registra la decisión y el botón se queda en «Aceptar».
const ACCEPT_LABEL: Partial<Record<SuggestionType, string>> = {
  create_company_target: "Aceptar y crear objetivo",
  enrich_company: "Aceptar y enriquecer la empresa",
  trigger_search: "Aceptar y lanzar la búsqueda",
  run_osm_search: "Aceptar y buscar empresas en el mapa",
}

export function acceptLabel(s: Pick<AgentSuggestion, "type" | "proposalId">): string {
  return (s.proposalId && ACCEPT_LABEL[s.type]) || "Aceptar"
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
