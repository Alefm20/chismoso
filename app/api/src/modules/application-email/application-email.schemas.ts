import { z } from 'zod';
import { EMAIL_TEMPLATE_KEYS } from '../email-templates/index.js';

export const prepareApplicationSchema = z.object({ jobOpportunityId: z.string().uuid() }).strict();
export type PrepareApplicationInput = z.infer<typeof prepareApplicationSchema>;

// Vista previa = borrador con plantilla + CV adjunto. El HTML nunca se envía: sale del texto + plantilla.
export const previewEmailSchema = z
  .object({
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(20_000),
    templateKey: z.enum(EMAIL_TEMPLATE_KEYS).optional(),
    attachCv: z.boolean().default(true),
  })
  .strict();
export type PreviewEmailInput = z.infer<typeof previewEmailSchema>;
