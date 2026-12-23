// Tipos de respuesta de la base de autonomía (system-settings, goals,
// agent-runs, notifications). La API no documenta respuestas en OpenAPI
// (DEC-027): reflejan el modelo Prisma serializado por Nest (fechas -> string).

export const ACTION_TYPES = ["search", "assess", "send"] as const
export type ActionType = (typeof ACTION_TYPES)[number]

export type AutonomyLevel = "AUTONOMOUS" | "PREPARE" | "EXTERNAL"
export type AutonomyPolicies = Record<ActionType, AutonomyLevel>

export interface Budgets {
  claudeRunsPerDay: number
  tokensPerDay: number
  searchesPerDay: number
}

export interface SystemSettings {
  autonomyPolicies: AutonomyPolicies
  budgets: Budgets
  killSwitch: boolean
  killSwitchAt: string | null
  updatedAt: string | null
}

export type AgentGoalStatus = "ACTIVE" | "PAUSED" | "STOPPED" | "COMPLETED"

/** Los que trabajan con horario; CLIENT es el objetivo libre, sin él. */
export const SCHEDULED_KINDS = ["VIGILAR_PRECIOS", "INFORME_SEMANAL", "REPARAR_CANALES"] as const
export type ScheduledKind = (typeof SCHEDULED_KINDS)[number]
/** Hora de Cuba; días de 1 (lunes) a 7 (domingo). */
export interface AgentSchedule {
  hour: number
  weekdays: number[]
}

/** Cuerpo de POST /goals para un agente programado. */
export interface NewScheduledAgent {
  kind: ScheduledKind
  title: string
  description?: string
  schedule: AgentSchedule
  budget: { maxTurns: number; tokensPerDay: number }
  /** Solo VIGILAR_PRECIOS. */
  params?: { minChangePct: number }
}

export interface AgentGoal {
  id: string
  kind: "CLIENT" | ScheduledKind
  title: string
  description: string | null
  targetCount: number | null
  progressCount: number
  status: AgentGoalStatus
  createdAt: string
  updatedAt: string
  stoppedAt: string | null
  schedule?: AgentSchedule | null
  params?: { minChangePct?: number } | null
  budget?: { maxTurns: number; tokensPerDay: number } | null
  /** Por qué lo paró el sistema; null si lo pausó una persona. */
  pausedReason?: string | null
  // Solo en GET /goals y GET /goals/:id.
  createdBy?: { id: string; name: string | null } | null
  lastRun?: Pick<AgentRun, "id" | "window" | "status" | "summary" | "error" | "startedAt" | "finishedAt"> | null
  nextRunAt?: string | null
}

export type AgentRunStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED" | "SKIPPED"
export type AgentRunStepStatus = "PENDING" | "RUNNING" | "DONE" | "FAILED" | "SKIPPED"
export type AgentRunStepKind = "check" | "searches" | "collect" | "claude" | "progress"

export type SuggestionStatus = "PENDING" | "ACCEPTED" | "DISMISSED" | "EXPIRED" | "FAILED"

export interface AgentSuggestion {
  type: string
  title: string
  reason: string
  // Ids reales del sistema, por nombre.
  refs: Record<string, string>
  // Si hay `proposalId`, el estado es el de su propuesta (la API es la fuente de verdad).
  status?: SuggestionStatus
  // ActionProposal que confirma la persona (B1-S5, AC11).
  proposalId?: string
}

export interface AgentRunStep {
  id: string
  runId: string
  order: number
  kind: AgentRunStepKind
  status: AgentRunStepStatus
  input: unknown
  // En el paso `claude`: { summary, progressDelta, suggestions, tokens }.
  output: (Record<string, unknown> & { suggestions?: AgentSuggestion[]; summary?: string }) | null
  error: string | null
  startedAt: string | null
  finishedAt: string | null
}

export interface AgentRun {
  id: string
  goalId: string
  backgroundTaskId: string | null
  window: string
  status: AgentRunStatus
  summary: string | null
  error: string | null
  claudeCalls: number
  tokensUsed: number
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  // GET /agent-runs incluye un resumen del objetivo.
  goal?: Pick<AgentGoal, "id" | "title">
}

export interface AgentRunDetail extends AgentRun {
  steps: AgentRunStep[]
  goal: AgentGoal
}

export type NotificationKind =
  | "APPROVAL_PENDING"
  | "PROPOSAL_PENDING"
  | "RUN_FAILED"
  | "BUDGET_EXHAUSTED"
  | "GOAL_COMPLETED"
  | "KILL_SWITCH"
  | "CHANNEL_BROKEN"
  | "RECIPE_PENDING"
  | "PRICE_CHANGED"
  | "PASSWORD_RESET_REQUESTED"

export interface AppNotification {
  id: string
  kind: NotificationKind
  severity: "INFO" | "WARNING" | "CRITICAL"
  title: string
  body: string | null
  link: string | null
  entityType: string | null
  entityId: string | null
  dedupeKey: string | null
  readAt: string | null
  /** Veces que se repitió mientras nadie lo leía. */
  count: number
  /** La última; null si no se agrupa. */
  lastAt: string | null
  createdAt: string
}
