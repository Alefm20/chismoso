import { z } from 'zod';

export const HIRING_SIGNAL_TYPES = [
  'VACANCY_WEB',
  'PUBLIC_ANNOUNCEMENT',
  'GROWTH',
  'NEW_PRODUCT',
  'DESCRIBED_TECH_NEED',
  'OTHER',
] as const;

export const createHiringSignalSchema = z.object({
  companyId: z.string().uuid(),
  type: z.enum(HIRING_SIGNAL_TYPES),
  url: z.string().url(),
  date: z.coerce.date(),
  excerpt: z.string().min(1),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
});
export type CreateHiringSignalInput = z.infer<typeof createHiringSignalSchema>;
