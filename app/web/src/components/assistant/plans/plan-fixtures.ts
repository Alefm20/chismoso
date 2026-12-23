import type { AgentPlan, AgentPlanStep } from "@/lib/api/agent-plan-types";

// Datos de ejemplo del plan: los usan los tests y la galería del design system.
export const PLAN_ID = "11111111-1111-4111-8111-111111111111";

export function samplePlan(overrides: Partial<AgentPlan> = {}, steps?: AgentPlanStep[]): AgentPlan {
  return {
    id: PLAN_ID,
    title: "Buscar empleadores de NestJS en Valencia",
    skill: "buscar-empleadores",
    scope: "companies",
    sessionId: null,
    origin: "CHAT",
    questions: [{ question: "¿Qué zona?", answer: "Valencia y alrededores" }],
    contemplates: ["Buscar y guardar empresas", "No contempla enviar correos"],
    limits: { search_companies: 20 },
    budget: { maxClaudeCalls: 12, maxTurnsPerStep: 8, maxMinutes: 30 },
    claudeCalls: 0,
    tokensUsed: 0,
    hash: "a".repeat(64),
    status: "PROPOSED",
    summary: null,
    error: null,
    expiresAt: "2026-12-16T10:00:00.000Z",
    approvedAt: null,
    rejectedAt: null,
    startedAt: null,
    finishedAt: null,
    createdAt: "2026-12-15T10:00:00.000Z",
    updatedAt: "2026-12-15T10:00:00.000Z",
    steps: steps ?? sampleSteps(),
    ...overrides,
  };
}

const emptyReport = { status: null, summary: "", findings: [], refs: {}, outOfScope: [] };

export function sampleSteps(statuses: AgentPlanStep["status"][] = ["PENDING", "PENDING", "PENDING", "PENDING"]): AgentPlanStep[] {
  const [s1, s2, s3, s4] = statuses;
  const base = { tools: [], skills: [], claudeCalls: 0, tokensUsed: 0, startedAt: null, finishedAt: null, error: null };
  return [
    { ...base, order: 1, wave: 1, subagentType: "buscador-empleadores", title: "Buscar empresas en Valencia", instructions: "Busca empresas de software en Valencia que usen NestJS.", dependsOn: [], status: s1, report: null },
    { ...base, order: 2, wave: 1, subagentType: "investigador-web", title: "Investigar el sector local", instructions: "Resume el ecosistema tecnológico de la zona.", dependsOn: [], status: s2, report: null },
    { ...base, order: 3, wave: 2, subagentType: "evaluador-empresa", title: "Evaluar las mejores empresas", instructions: "Puntúa el encaje de cada empresa encontrada.", dependsOn: [1, 2], status: s3, report: s3 === "DONE" ? { ...emptyReport, status: "DONE", summary: "Evaluadas 5 empresas.", findings: ["Acme encaja (82)"], refs: { Company: ["c-1"] } } : null },
    { ...base, order: 4, wave: 3, subagentType: "clasificador-clientes", title: "Clasificar posibles clientes", instructions: "Clasifica los negocios hallados.", dependsOn: [3], status: s4, report: null },
  ];
}
