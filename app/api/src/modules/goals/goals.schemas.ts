import { z } from 'zod';
import { budgetSchema, paramsSchema, SCHEDULED_KINDS, scheduleSchema } from './scheduled-agents.js';

const title = z.string().trim().min(3).max(200);
const description = z.string().trim().max(2000);

/** Lo de un agente programado que se puede no decir: cada tipo tiene su horario y su presupuesto. */
const options = {
  schedule: scheduleSchema.optional(),
  budget: budgetSchema.partial().optional(),
  params: paramsSchema.optional(),
};

export const createGoalSchema = z
  .object({
    kind: z.enum(['CLIENT', ...SCHEDULED_KINDS]),
    title,
    description: description.optional(),
    targetCount: z.number().int().positive().max(1000).optional(),
    ...options,
  })
  .superRefine((g, ctx) => {
    const no = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (g.kind === 'CLIENT') {
      for (const key of ['schedule', 'budget', 'params'] as const) if (g[key]) no(key, 'solo para agentes programados');
    } else if (g.targetCount) no('targetCount', 'un agente programado no tiene meta');
    if (g.params && g.kind !== 'VIGILAR_PRECIOS') no('params', 'solo para VIGILAR_PRECIOS');
  });
export type CreateGoalInput = z.infer<typeof createGoalSchema>;

/** Lo que puede proponer el asistente: solo los tipos programados y con un texto corto. */
export const proposeAgentSchema = z
  .object({ kind: z.enum(SCHEDULED_KINDS), title: title.max(120), description: description.max(500).optional(), ...options })
  .strict()
  .refine((g) => !g.params || g.kind === 'VIGILAR_PRECIOS', { path: ['params'], message: 'solo para VIGILAR_PRECIOS' });
export type ProposeAgentInput = z.infer<typeof proposeAgentSchema>;

export const GOAL_TRANSITIONS = ['pause', 'resume', 'stop'] as const;
export type GoalTransition = (typeof GOAL_TRANSITIONS)[number];
