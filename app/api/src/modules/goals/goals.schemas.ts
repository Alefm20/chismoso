import { z } from 'zod';

export const createGoalSchema = z.object({
  kind: z.enum(['JOBS', 'EMPLOYER', 'CLIENT']),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(2000).optional(),
  targetCount: z.number().int().positive().max(1000).optional(),
  searchDefinitionIds: z.array(z.string().uuid()).max(20).default([]),
});
export type CreateGoalInput = z.infer<typeof createGoalSchema>;

export const GOAL_TRANSITIONS = ['pause', 'resume', 'stop'] as const;
export type GoalTransition = (typeof GOAL_TRANSITIONS)[number];
