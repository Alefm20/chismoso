// Datos mínimos de un AgentPlan ficticio para los e2e.
export const planData = (over: { title?: string; status?: 'PROPOSED' | 'APPROVED' | 'RUNNING' | 'DONE' | 'NEEDS_ATTENTION' | 'CANCELLED'; summary?: string; expiresAt?: Date } = {}) => ({
  title: 'Plan de prueba',
  skill: 'mercado',
  scope: 'agent',
  origin: 'CHAT' as const,
  questions: [],
  contemplates: ['leer datos'],
  limits: {},
  budget: { maxClaudeCalls: 2, maxTurnsPerStep: 3, maxMinutes: 5 },
  hash: 'h',
  status: 'PROPOSED' as const,
  expiresAt: new Date(Date.now() + 3_600_000),
  ...over,
});

export const stepData = (order: number, over: { status?: 'PENDING' | 'QUEUED' | 'RUNNING' | 'DONE'; report?: object } = {}) => ({
  order,
  wave: 1,
  subagentType: 'investigador-web',
  title: `Paso ${order}`,
  instructions: 'nada',
  tools: [],
  skills: [],
  dependsOn: [],
  ...over,
});
