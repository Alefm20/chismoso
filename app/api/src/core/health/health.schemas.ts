import { z } from 'zod';
import { ScrapeRunStatus } from '../../generated/prisma/enums.js';

export const HealthDetailsSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.literal('up'),
  worker: z.object({
    status: z.enum(['up', 'down', 'unknown']),
    lastSeenAt: z.date().nullable(),
  }),
  collection: z.object({
    status: z.enum(['not_scheduled', 'waiting', 'ok', 'late']),
    dailyChannels: z.number().int(),
    staleAfterHours: z.number().int(),
    lastSuccessAt: z.date().nullable(),
    lastRun: z.object({ status: z.enum(ScrapeRunStatus), startedAt: z.date(), endedAt: z.date().nullable() }).nullable(),
  }),
});
export type HealthDetails = z.infer<typeof HealthDetailsSchema>;
