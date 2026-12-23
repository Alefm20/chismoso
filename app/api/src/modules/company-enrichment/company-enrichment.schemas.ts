import { z } from 'zod';
import { ENRICH_BULK_MAX } from './company-enrichment.service.js';

export const enrichTargetsSchema = z.object({
  targetIds: z.array(z.string().uuid()).min(1).max(ENRICH_BULK_MAX),
});
export type EnrichTargetsInput = z.infer<typeof enrichTargetsSchema>;

// Body opcional de POST /companies/:id/enrich. Sin body = SCRAPER (consumidores actuales).
export const enrichCompanySchema = z
  .object({ mode: z.enum(['SCRAPER', 'AGENT']).default('SCRAPER') })
  .strict()
  .default({ mode: 'SCRAPER' });
export type EnrichCompanyInput = z.infer<typeof enrichCompanySchema>;
