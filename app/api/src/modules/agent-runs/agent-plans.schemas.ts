import { z } from 'zod';

// Topes de tamaño de lo que el plugin/web puede enviar al proponer un plan.
export const PLAN_LIMITS = {
  title: 200,
  instructions: 8000,
  steps: 20,
  questions: 20,
  contemplates: 30,
  text: 500,
  answer: 2000,
} as const;

const step = z
  .object({
    order: z.number().int().min(1).max(100),
    wave: z.number().int().min(1).max(20),
    subagentType: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(PLAN_LIMITS.title),
    instructions: z.string().trim().min(1).max(PLAN_LIMITS.instructions),
    dependsOn: z.array(z.number().int().min(1).max(100)).max(PLAN_LIMITS.steps).default([]),
  })
  .strict();

export const createAgentPlanSchema = z
  .object({
    skill: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(PLAN_LIMITS.title),
    sessionId: z.string().trim().min(1).max(100).optional(),
    origin: z.enum(['CHAT', 'USER_REQUEST']),
    questions: z
      .array(z.object({ question: z.string().max(PLAN_LIMITS.text), answer: z.string().max(PLAN_LIMITS.answer) }).strict())
      .max(PLAN_LIMITS.questions)
      .default([]),
    contemplates: z.array(z.string().trim().min(1).max(PLAN_LIMITS.text)).min(1).max(PLAN_LIMITS.contemplates),
    limits: z.record(z.string().max(80), z.number().int().min(1).max(10_000)).refine((o) => Object.keys(o).length <= 30, 'demasiados límites').default({}),
    budget: z
      .object({
        maxClaudeCalls: z.number().int().min(1).max(1000),
        maxTurnsPerStep: z.number().int().min(1).max(1000),
        maxMinutes: z.number().int().min(1).max(1440),
      })
      .strict(),
    steps: z.array(step).min(1).max(PLAN_LIMITS.steps),
  })
  .strict();
export type CreateAgentPlanBody = z.infer<typeof createAgentPlanSchema>;

export const approveAgentPlanSchema = z.object({ hash: z.string().trim().min(1).max(200) }).strict();
export type ApproveAgentPlanBody = z.infer<typeof approveAgentPlanSchema>;

export const PLAN_STATUSES = ['PROPOSED', 'APPROVED', 'RUNNING', 'DONE', 'REJECTED', 'FAILED', 'EXPIRED', 'CANCELLED', 'NEEDS_ATTENTION'] as const;

export const listAgentPlansQuerySchema = z
  .object({
    status: z.enum(PLAN_STATUSES).optional(),
    sessionId: z.string().trim().min(1).max(100).optional(),
    active: z.enum(['true', 'false']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();
export type ListAgentPlansQuery = z.infer<typeof listAgentPlansQuerySchema>;
