import { z } from 'zod';

export const recordEventSchema = z.object({
  type: z.enum(['DELIVERED', 'BOUNCED', 'REPLY_RECEIVED', 'ERROR']),
  detail: z.record(z.string(), z.unknown()).optional(),
});
export type RecordEventInput = z.infer<typeof recordEventSchema>;

// GET /communications/overview: lectura para el asistente (list_communications).
export const overviewQuerySchema = z.object({
  companyTargetId: z.string().uuid().optional(),
  delivery: z.enum(['SENT', 'QUEUED', 'UNKNOWN_OUTCOME', 'CANCELLED', 'NOT_SENT']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type OverviewQuery = z.infer<typeof overviewQuerySchema>;
