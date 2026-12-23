import { z } from 'zod';

export const createAssessmentSchema = z.union([
  z.object({ targetType: z.literal('JOB_OPPORTUNITY'), targetId: z.string().uuid() }),
  z.object({ targetType: z.literal('COMPANY_TARGET'), targetId: z.string().uuid() }),
]);
export type CreateAssessmentInput = z.infer<typeof createAssessmentSchema>;

export const listAssessmentsQuerySchema = z.object({
  targetType: z.enum(['JOB_OPPORTUNITY', 'COMPANY_TARGET']).optional(),
  targetId: z.string().uuid().optional(),
});
export type ListAssessmentsQuery = z.infer<typeof listAssessmentsQuerySchema>;

export const setExplanationSchema = z.object({
  explanation: z.string().min(1),
});
export type SetExplanationInput = z.infer<typeof setExplanationSchema>;
