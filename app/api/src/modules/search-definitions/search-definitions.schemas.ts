import { z } from 'zod';
import { SOURCE_PATHS } from '../sources/sources.schemas.js';
import { SEARCH_FREQUENCIES, SOURCE_PURPOSES, TRIGGER_KINDS } from './triggers.js';

const triggersSchema = z.array(z.enum(TRIGGER_KINDS)).min(1);
const frequencySchema = z.enum(SEARCH_FREQUENCIES);

// SCHEDULED necesita frecuencia; sin SCHEDULED, la frecuencia sobra.
function scheduledNeedsFrequency(
  value: { triggers?: string[]; frequency?: string | null },
  ctx: z.RefinementCtx,
) {
  if (value.triggers?.includes('SCHEDULED') && !value.frequency) {
    ctx.addIssue({
      code: 'custom',
      path: ['frequency'],
      message: 'el activador SCHEDULED necesita una frecuencia',
    });
  }
}

export const createSearchDefinitionSchema = z
  .object({
    name: z.string().min(1),
    path: z.enum(SOURCE_PATHS),
    sourceIds: z.array(z.string().uuid()).min(1),
    terms: z.array(z.string()).default([]),
    zones: z.array(z.string()).default([]),
    technologies: z.array(z.string()).default([]),
    filters: z.record(z.string(), z.unknown()).optional(),
    schedule: z.string().optional(),
    triggers: triggersSchema.default(['MANUAL', 'AGENT']),
    purpose: z.enum(SOURCE_PURPOSES).optional(),
    frequency: frequencySchema.optional(),
  })
  .superRefine(scheduledNeedsFrequency);
export type CreateSearchDefinitionInput = z.infer<typeof createSearchDefinitionSchema>;

export const updateSearchDefinitionSchema = z
  .object({
    name: z.string().min(1).optional(),
    active: z.boolean().optional(),
    terms: z.array(z.string()).optional(),
    zones: z.array(z.string()).optional(),
    technologies: z.array(z.string()).optional(),
    filters: z.record(z.string(), z.unknown()).optional(),
    schedule: z.string().optional(),
    triggers: triggersSchema.optional(),
    frequency: frequencySchema.nullable().optional(),
  })
  .superRefine(scheduledNeedsFrequency);
export type UpdateSearchDefinitionInput = z.infer<typeof updateSearchDefinitionSchema>;

// Cuerpo opcional: los clientes antiguos hacen POST sin cuerpo (MANUAL).
export const triggerRunsSchema = z
  .object({ trigger: z.enum(['MANUAL', 'AGENT']).default('MANUAL') })
  .default({ trigger: 'MANUAL' });
export type TriggerRunsInput = z.infer<typeof triggerRunsSchema>;

export const reportRunResultSchema = z.object({
  newCount: z.number().int().nonnegative().optional(),
  updatedCount: z.number().int().nonnegative().optional(),
  duplicateCount: z.number().int().nonnegative().optional(),
  errorCount: z.number().int().nonnegative().optional(),
  errors: z.record(z.string(), z.unknown()).optional(),
  finished: z.boolean().default(false),
});
export type ReportRunResultInput = z.infer<typeof reportRunResultSchema>;
