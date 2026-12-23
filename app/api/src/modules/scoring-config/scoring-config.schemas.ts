import { z } from 'zod';

export const criterionSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  weight: z.number().positive(),
});

export const createScoringConfigSchema = z.object({
  criteria: z.array(criterionSchema).min(1),
  disqualifyingCriteria: z.array(z.object({ key: z.string().min(1), label: z.string().min(1) })).default([]),
  threshold: z.number().int().min(0).default(0),
  aiExplanationEnabled: z.boolean().default(true),
});
export type CreateScoringConfigInput = z.infer<typeof createScoringConfigSchema>;
