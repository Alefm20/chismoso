import { z } from 'zod';
import { createCompanySchema, httpUrlSchema } from '../companies/companies.schemas.js';

export const createOpportunitySchema = z.object({
  sourceId: z.string().uuid(),
  company: createCompanySchema,
  title: z.string().min(1),
  description: z.string().optional(),
  requirements: z.string().optional(),
  technologies: z.array(z.string()).default([]),
  modality: z.string().optional(),
  location: z.string().optional(),
  salaryMin: z.number().int().nonnegative().optional(),
  salaryMax: z.number().int().nonnegative().optional(),
  salaryCurrency: z.string().min(1).max(10).optional(),
  contractType: z.enum(['full_time', 'part_time', 'hourly']).optional(),
  originalUrl: z.string().url(),
  publishedAt: z.coerce.date().optional(),
});
export type CreateOpportunityInput = z.infer<typeof createOpportunitySchema>;

// Oferta pegada o adjunta por la persona (DEC-105): sin fuente ni empresa
// estructurada; la empresa se reconcilia por nombre.
export const createManualOpportunitySchema = z.object({
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().min(1).max(200),
  url: httpUrlSchema.optional(),
  description: z.string().trim().min(20).max(20000),
  location: z.string().trim().min(1).max(200).optional(),
});
export type CreateManualOpportunityInput = z.infer<typeof createManualOpportunitySchema>;

export const listOpportunitiesQuerySchema = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  certainty: z.enum(['VERIFIED_VACANCY', 'OUTDATED', 'INSUFFICIENT_INFO']).optional(),
  lifecycle: z
    .enum(['DETECTED', 'NORMALIZED', 'VERIFIED_ACTIVE', 'OUTDATED', 'DUPLICATE'])
    .optional(),
  sort: z.enum(['date', 'score']).default('date'),
});
export type ListOpportunitiesQuery = z.infer<typeof listOpportunitiesQuerySchema>;
