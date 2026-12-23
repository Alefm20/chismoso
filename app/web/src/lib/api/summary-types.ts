// La API no documenta los esquemas de respuesta en OpenAPI; este tipo refleja
// GET /summary (findwork-api/src/summary/summary.service.ts).

export type AttentionKey =
  | "pending_drafts"
  | "unread_replies"
  | "due_follow_ups"
  | "failing_sources"
  | "failed_tasks"
  | "mail_disconnected"

export interface SummaryKpi {
  value: number
  /** Mismo recuento del periodo anterior; null si no hay histórico comparable. */
  previous: number | null
}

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

export interface Summary {
  period: 7 | 30
  generatedAt: string
  kpis: {
    emailsSent: SummaryKpi
    repliesReceived: SummaryKpi
    newOpportunities: SummaryKpi
    activeApplications: SummaryKpi
  }
  attention: { key: AttentionKey; count: number; severity: "info" | "warning" | "error" }[]
  activity: SummaryActivityItem[]
  health: {
    sourcesEnabled: number
    sourcesFailing: number
    tasksRunning: number
    tasksFailed: number
    mailAccount: "CONNECTED" | "EXPIRED" | "REVOKED" | null
  }
  setup: {
    hasResume: boolean
    hasSources: boolean
    hasOpportunities: boolean
    hasCompanies: boolean
    hasApplications: boolean
    hasMailAccount: boolean
  }
}
