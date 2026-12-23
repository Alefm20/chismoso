import { z } from 'zod';

export const createApplicationSchema = z
  .object({
    targetType: z.enum(['JOB_OPPORTUNITY', 'COMPANY_TARGET']),
    jobOpportunityId: z.string().uuid().optional(),
    companyTargetId: z.string().uuid().optional(),
  })
  .refine(
    (d) =>
      (d.targetType === 'JOB_OPPORTUNITY') === Boolean(d.jobOpportunityId) &&
      (d.targetType === 'COMPANY_TARGET') === Boolean(d.companyTargetId),
    { message: 'targetType must match exactly one of jobOpportunityId/companyTargetId' },
  );
export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;

export const updateStageSchema = z.object({
  stage: z.enum([
    'PREPARING',
    'SENT',
    'IN_PROCESS',
    'INTERVIEW',
    'OFFER',
    'REJECTED',
    'NO_RESPONSE',
    'WITHDRAWN',
  ]),
});
export type UpdateStageInput = z.infer<typeof updateStageSchema>;

// B2: artefactos versionados. El hash lo calcula el servidor (nunca se acepta
// uno del cliente). `content` = texto; `contentBase64` = bytes (PDF) que el servidor
// guarda; la storageKey la genera el servidor, nunca el cliente.
export const createArtifactSchema = z
  .object({
    kind: z.enum(['CV_PDF', 'CV_ATS_PDF', 'COVER_LETTER_PDF', 'COVER_LETTER_TEXT', 'COMMON_ANSWERS']),
    content: z.string().min(1).max(200_000).optional(),
    contentBase64: z.string().min(1).max(20_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional(),
    filename: z.string().min(1).max(200).optional(),
    provenance: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()
  .refine((d) => (d.content !== undefined) !== (d.contentBase64 !== undefined), {
    message: 'send exactly one of content or contentBase64',
  });
export type CreateArtifactInput = z.infer<typeof createArtifactSchema>;

export const createAttemptSchema = z
  .object({
    channel: z.enum(['EMAIL', 'FORM']),
    outreachDraftId: z.string().uuid().optional(),
  })
  .strict();
export type CreateAttemptInput = z.infer<typeof createAttemptSchema>;

// Marcar un intento FORM como presentado: con confirmación ATS -> PRESENTED; sin ella -> PRESENTED_UNVERIFIED.
export const markPresentedSchema = z
  .object({
    atsConfirmationMessageId: z.string().min(1).max(200).optional(),
    evidence: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type MarkPresentedInput = z.infer<typeof markPresentedSchema>;
