// Tipos de respuesta de los planes de subagentes (/agent-plans). La API no
// documenta respuestas en OpenAPI (DEC-027): reflejan lo que serializa Nest
// (fechas -> string). Ver app/api/src/modules/agent-runs/agent-plans*.ts.

export const AGENT_PLAN_STATUSES = ["PROPOSED", "APPROVED", "RUNNING", "DONE", "REJECTED", "FAILED", "EXPIRED", "CANCELLED", "NEEDS_ATTENTION"] as const
export type AgentPlanStatus = (typeof AGENT_PLAN_STATUSES)[number]
export type AgentPlanOrigin = "CHAT" | "USER_REQUEST" | "AGENT"
export type AgentPlanStepStatus = "PENDING" | "QUEUED" | "RUNNING" | "DONE" | "DONE_WITH_CONCERNS" | "NEEDS_CONTEXT" | "BLOCKED" | "FAILED" | "SKIPPED" | "CANCELLED"

export interface AgentPlanStepReport {
  status: "DONE" | "DONE_WITH_CONCERNS" | "NEEDS_CONTEXT" | "BLOCKED" | null
  summary: string
  findings: (string | Record<string, unknown>)[]
  refs: Record<string, string[]>
  outOfScope: { tool: string; params: string; reason: string }[]
}

export interface AgentPlanStep {
  order: number
  wave: number
  subagentType: string
  title: string
  // Solo en el detalle (GET /agent-plans/:id); la lista no los trae.
  instructions?: string
  tools?: string[]
  skills?: string[]
  dependsOn?: number[]
  status: AgentPlanStepStatus
  /** Tool que el subagente usa ahora (solo con el paso RUNNING). */
  currentAction?: string | null
  report: AgentPlanStepReport | null
  claudeCalls: number
  tokensUsed: number
  startedAt: string | null
  finishedAt: string | null
  error: string | null
}

export interface AgentPlan {
  id: string
  title: string
  skill: string
  scope: string
  sessionId: string | null
  origin: AgentPlanOrigin
  questions: { question: string; answer: string }[]
  contemplates: string[]
  limits: Record<string, number>
  budget: { maxClaudeCalls: number; maxTurnsPerStep: number; maxMinutes: number }
  claudeCalls: number
  tokensUsed: number
  hash: string
  status: AgentPlanStatus
  summary: string | null
  error: string | null
  expiresAt: string
  approvedAt: string | null
  rejectedAt: string | null
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
  updatedAt: string
  steps: AgentPlanStep[]
}

export interface AgentPlanList {
  items: AgentPlan[]
  total: number
  limit: number
  offset: number
}

export interface AgentPlanActivity {
  steps: {
    planId: string
    planTitle: string
    order: number
    wave: number
    subagentType: string
    title: string
    status: "RUNNING" | "QUEUED"
    startedAt: string | null
    currentAction?: string | null
  }[]
  plans: { id: string; title: string; status: "APPROVED" | "RUNNING"; startedAt: string | null; approvedAt: string | null }[]
}

// Evento SSE de GET /agent-plans/events y /agent-plans/:id/events.
export interface AgentPlanEvent {
  planId: string
  stepOrder?: number
  type: "plan.status" | "step.status" | "step.action" | "wave.coordinated"
  status: string
  action?: string | null
  at: string
}

// Estados finales: el stream de un plan se cierra al alcanzarlos.
export const isAgentPlanTerminal = (status: AgentPlanStatus) => !["PROPOSED", "APPROVED", "RUNNING"].includes(status)
