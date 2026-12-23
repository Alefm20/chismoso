import { z } from 'zod';

export const createEvidenceSchema = z.object({
  entityType: z.string().min(1),
  entityId: z.string().min(1),
  url: z.string().url(),
  retrievedAt: z.coerce.date(),
  excerpt: z.string().min(1),
  type: z.enum(['FACT', 'INFERENCE']),
});
export type CreateEvidenceInput = z.infer<typeof createEvidenceSchema>;

export const listEvidenceQuerySchema = z.object({
  entityType: z.string().min(1),
  entityId: z.string().min(1),
});
export type ListEvidenceQuery = z.infer<typeof listEvidenceQuerySchema>;
