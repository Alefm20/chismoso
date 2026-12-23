import { z } from 'zod';

export const FACT_KINDS = [
  'EXPERIENCE',
  'SKILL',
  'TECHNOLOGY',
  'PROJECT',
  'ACHIEVEMENT',
  'EDUCATION',
  'LANGUAGE',
  'LINK',
] as const;

export const FACT_ORIGINS = [
  'ORIGINAL_CV',
  'EXTRACTED_AI',
  'CORRECTED_USER',
  'INFERRED_AGENT',
] as const;

export const FACT_STATUSES = [
  'PENDING_REVIEW',
  'CONFIRMED',
  'CORRECTED',
  'REJECTED',
] as const;

export const createFactSchema = z.object({
  kind: z.enum(FACT_KINDS),
  content: z.string().min(1),
  documentId: z.string().uuid().optional(),
  sourceQuote: z.string().optional(),
  origin: z.enum(FACT_ORIGINS),
});
export type CreateFactInput = z.infer<typeof createFactSchema>;

export const listFactsQuerySchema = z.object({
  status: z.enum(FACT_STATUSES).optional(),
});
export type ListFactsQuery = z.infer<typeof listFactsQuerySchema>;

// Revisión humana (RULE-004): confirmar deja el contenido tal cual;
// corregir exige el contenido nuevo y pasa el origen a CORRECTED_USER;
// rechazar no borra el hecho, solo cambia su estado.
export const reviewFactSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('CONFIRM') }),
  z.object({ decision: z.literal('CORRECT'), content: z.string().min(1) }),
  z.object({ decision: z.literal('REJECT') }),
]);
export type ReviewFactInput = z.infer<typeof reviewFactSchema>;

// Texto del CV para el asistente: tope de caracteres para no llenar su contexto.
export const RESUME_TEXT_DEFAULT_CHARS = 12000;
export const resumeTextQuerySchema = z.object({
  maxChars: z.coerce.number().int().min(500).max(40000).default(RESUME_TEXT_DEFAULT_CHARS),
});
export type ResumeTextQuery = z.infer<typeof resumeTextQuerySchema>;

export const jobPreferenceDataSchema = z.object({
  positions: z.array(z.string()).default([]),
  seniority: z.string().optional(),
  technologies: z.array(z.string()).default([]),
  modality: z.enum(['REMOTE', 'HYBRID', 'ONSITE']).optional(),
  locations: z.array(z.string()).default([]),
  salaryMin: z.number().int().nonnegative().optional(),
  salaryMax: z.number().int().nonnegative().optional(),
  contractType: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
});

export const updatePreferencesSchema = z.object({
  data: jobPreferenceDataSchema.partial(),
  confirmFields: z.array(z.string()).default([]),
});
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesSchema>;

export const TECH_CATEGORIES = [
  'FRONTEND',
  'BACKEND',
  'DATABASE',
  'DEVOPS',
  'CLOUD',
  'MOBILE',
  'TESTING',
  'OTHER',
] as const;

export const createTechnologySchema = z.object({
  category: z.enum(TECH_CATEGORIES),
  name: z.string().trim().min(1),
});
export type CreateTechnologyInput = z.infer<typeof createTechnologySchema>;

export const setSkillsSchema = z.object({
  technologyIds: z.array(z.string().uuid()),
});
export type SetSkillsInput = z.infer<typeof setSkillsSchema>;
