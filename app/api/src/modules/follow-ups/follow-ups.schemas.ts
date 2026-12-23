import { z } from 'zod';

export const createFollowUpSchema = z.object({
  dueDate: z.coerce.date(),
  note: z.string().optional(),
});
export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;

export const updateFollowUpSchema = z.object({
  status: z.enum(['DONE', 'SKIPPED']),
});
export type UpdateFollowUpInput = z.infer<typeof updateFollowUpSchema>;
