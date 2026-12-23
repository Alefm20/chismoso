import { z } from 'zod';
import { EMAIL_TEMPLATE_KEYS } from '../email-templates/index.js';

export const createDraftSchema = z
  .object({
    targetType: z.enum(['JOB_OPPORTUNITY', 'COMPANY_TARGET']),
    jobOpportunityId: z.string().uuid().optional(),
    companyTargetId: z.string().uuid().optional(),
    recipientChannelId: z.string().uuid(),
    subject: z.string().min(1),
    body: z.string().min(1),
    // Adjuntos: un artefacto de la candidatura se indica como `artifact:<id>`.
    attachments: z.array(z.string()).default([]),
    // B2: plantilla del correo HTML (la versión la pone el servidor).
    templateKey: z.enum(EMAIL_TEMPLATE_KEYS).optional(),
    citedFactIds: z.array(z.string()).default([]),
    citedEvidenceIds: z.array(z.string()).default([]),
  })
  .refine(
    (d) =>
      (d.targetType === 'JOB_OPPORTUNITY') === Boolean(d.jobOpportunityId) &&
      (d.targetType === 'COMPANY_TARGET') === Boolean(d.companyTargetId),
    { message: 'targetType must match exactly one of jobOpportunityId/companyTargetId' },
  );
export type CreateDraftInput = z.infer<typeof createDraftSchema>;

// REQ-014: editar crea una versión nueva; solo se puede cambiar lo que
// compone el hash (RULE-002) más los metadatos de citación.
export const reviseDraftSchema = z.object({
  recipientChannelId: z.string().uuid().optional(),
  subject: z.string().min(1).optional(),
  body: z.string().min(1).optional(),
  attachments: z.array(z.string()).optional(),
  // null quita la plantilla (vuelve a texto plano).
  templateKey: z.enum(EMAIL_TEMPLATE_KEYS).nullable().optional(),
  citedFactIds: z.array(z.string()).optional(),
  citedEvidenceIds: z.array(z.string()).optional(),
});
export type ReviseDraftInput = z.infer<typeof reviseDraftSchema>;
