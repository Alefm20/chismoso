// La API no documenta los esquemas de respuesta en OpenAPI; este tipo refleja
// GET /summary (app/api/src/modules/summary/summary.service.ts).

export interface SummaryActivityItem {
  id: string
  action: string
  actorType: "PERSON" | "AGENT" | "SYSTEM"
  actorId: string | null
  entityType: string
  entityId: string
  subject: string | null
  detail: string | null
  occurredAt: string
}

/** Solo lo que pinta la web; la API puede devolver más campos. */
export interface Summary {
  attention: { key: string; count: number; severity: "info" | "warning" | "error" }[]
  activity: SummaryActivityItem[]
}
