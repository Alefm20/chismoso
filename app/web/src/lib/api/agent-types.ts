// La API no documenta los esquemas de respuesta en OpenAPI (solo los de
// petición, ver DEC-027/zod-openapi en findwork-api); estos tipos reflejan
// el modelo Prisma tal como serializa Nest sobre JSON (fechas -> string).

export type BackgroundTaskStatus =
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "PAUSED"
  | "CANCELLED"

export type BackgroundTaskExecutor = "SYSTEM" | "CLAUDE_CODE" | "MODEL_API"

export interface BackgroundTask {
  id: string
  type: string
  idempotencyKey: string
  status: BackgroundTaskStatus
  attempts: number
  maxAttempts: number
  progress: number | null
  error: string | null
  executor: BackgroundTaskExecutor
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export type AuditActorType = "PERSON" | "AGENT" | "SYSTEM"

export interface AuditEvent {
  id: string
  actorType: AuditActorType
  actorId: string | null
  action: string
  entityType: string
  entityId: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  occurredAt: string
}
