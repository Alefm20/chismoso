import type { SendLimits } from "./send-types"

// Tipos de respuesta de la base de autonomía (system-settings, goals,
// agent-runs, notifications). La API no documenta respuestas en OpenAPI
// (DEC-027): reflejan el modelo Prisma serializado por Nest (fechas -> string).

export const ACTION_TYPES = [
  "search",
  "enrich_company",
  "assess",
  "propose_companies",
  "create_company_target",
  "draft_outreach",
  "resume_version",
  "send",
] as const
export type ActionType = (typeof ACTION_TYPES)[number]

export type AutonomyLevel = "AUTONOMOUS" | "PREPARE" | "EXTERNAL"
export type AutonomyPolicies = Record<ActionType, AutonomyLevel>

export interface Budgets {
  claudeRunsPerDay: number
  tokensPerDay: number
  draftsPerDay: number
  searchesPerDay: number
}

export interface SystemSettings {
  autonomyPolicies: AutonomyPolicies
  budgets: Budgets
  sendLimits: SendLimits
  killSwitch: boolean
  killSwitchAt: string | null
  updatedAt: string | null
}

export type AgentGoalKind = "JOBS" | "EMPLOYER" | "CLIENT"
export type AgentGoalStatus = "ACTIVE" | "PAUSED" | "STOPPED" | "COMPLETED"

export interface AgentGoal {
  id: string
  kind: AgentGoalKind
  title: string
  description: string | null
  targetCount: number | null
  progressCount: number
  status: AgentGoalStatus
  searchDefinitionIds: string[]
  createdAt: string
  updatedAt: string
  stoppedAt: string | null
}

export type AgentRunStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED" | "SKIPPED"
export type AgentRunStepStatus = "PENDING" | "RUNNING" | "DONE" | "FAILED" | "SKIPPED"
export type AgentRunStepKind = "check" | "searches" | "collect" | "claude" | "progress"

export type SuggestionType =
  | "create_company_target"
  | "draft_outreach"
  | "resume_version"
  | "apply"
  | "trigger_search"
  | "enrich_company"
  | "run_osm_search"
  | "other"

export type SuggestionStatus = "PENDING" | "ACCEPTED" | "DISMISSED" | "EXPIRED" | "FAILED"

export interface AgentSuggestion {
  type: SuggestionType
  title: string
  reason: string
  // Ids reales del sistema: companyId, opportunityId, companyTargetId…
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
  goal?: Pick<AgentGoal, "id" | "title" | "kind">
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
  | "SEND_QUEUE"
  | "INTERVIEW"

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
  createdAt: string
}
