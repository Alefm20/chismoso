import { z } from 'zod';
import { SOURCE_PURPOSES, TRIGGER_KINDS } from '../search-definitions/triggers.js';

export const SOURCE_PATHS = ['PORTAL', 'GOOGLE_MAPS', 'WEB_PROSPECTING', 'OSM', 'OVERTURE'] as const;
export const SOURCE_ACCESS = ['API', 'FEED', 'RSS', 'CAREERS_PAGE', 'MANUAL'] as const;

export const createSourceSchema = z.object({
  name: z.string().min(1),
  path: z.enum(SOURCE_PATHS),
  access: z.enum(SOURCE_ACCESS),
  baseUrl: z.string().url().optional(),
  termsNotes: z.string().optional(),
  // Si no se indican, se derivan de path/access (defaultAllowedTriggers).
  allowedTriggers: z.array(z.enum(TRIGGER_KINDS)).optional(),
  executor: z.enum(['WORKER', 'AGENT']).optional(),
  purposes: z.array(z.enum(SOURCE_PURPOSES)).optional(),
});
export type CreateSourceInput = z.infer<typeof createSourceSchema>;

export const updateSourceSchema = z.object({
  enabled: z.boolean().optional(),
  termsNotes: z.string().optional(),
  baseUrl: z.string().url().optional(),
  allowedTriggers: z.array(z.enum(TRIGGER_KINDS)).optional(),
  purposes: z.array(z.enum(SOURCE_PURPOSES)).optional(),
});
export type UpdateSourceInput = z.infer<typeof updateSourceSchema>;
