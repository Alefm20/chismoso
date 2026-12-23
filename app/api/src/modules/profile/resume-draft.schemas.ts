import { z } from 'zod';
import { resumeMasterSchema } from './resume-generation/resume-master.js';

export const saveDraftSchema = z
  .object({
    content: resumeMasterSchema,
    // Sin él, el último CV subido.
    sourceResumeId: z.string().uuid().optional(),
  })
  .strict();
export type SaveDraftInput = z.infer<typeof saveDraftSchema>;
