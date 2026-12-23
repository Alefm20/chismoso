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

export interface SummaryPriceChange {
  offerId: string
  offerTitle: string
  competitor: { id: string; name: string } | null
  /** El producto nuestro; null si la oferta no está emparejada. */
  product: { id: string; name: string } | null
  before: { amount: string; currency: string }
  after: { amount: string; currency: string }
  /** Null si cambió de moneda y falta el valor en USD. */
  changePct: number | null
  /** AAAA-MM-DD. */
  date: string
}

export interface SummaryChannel {
  id: string
  name: string
  health: "ROTO" | "DEGRADADO"
  lastRun: { id: string; status: string; endedAt: string | null; reason: string | null } | null
}

/** Solo lo que pinta la web; la API puede devolver más campos. */
export interface Summary {
  period: number
  generatedAt: string
  attention: { key: string; count: number; severity: "info" | "warning" | "error" }[]
  activity: SummaryActivityItem[]
  /** Null sin `ofertas.ver`. Los de productos nuestros, primero. */
  priceChanges: { total: number; ours: number; items: SummaryPriceChange[] } | null
  /** Solo los que se leen mal. Null sin `canales.ver`. */
  channels: { broken: number; degraded: number; items: SummaryChannel[] } | null
}
