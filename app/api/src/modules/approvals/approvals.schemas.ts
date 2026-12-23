import { z } from 'zod';

const APPROVAL_TTL_HOURS = 24; // DEC pendiente de ajuste fino; de momento fijo para el MVP.

export const createApprovalSchema = z.object({
  draftId: z.string().uuid(),
  channel: z.enum(['DASHBOARD', 'CLI']),
});
export type CreateApprovalInput = z.infer<typeof createApprovalSchema>;

export { APPROVAL_TTL_HOURS };

// Hook PreToolUse del plugin (Gmail MCP): ¿este envío concreto tiene una
// aprobación válida? consume=true la gasta (una sola vez).
export const verifyApprovalSchema = z.object({
  to: z.string().min(3).max(320),
  subject: z.string().max(1000),
  body: z.string().max(200_000),
  cc: z.array(z.string().max(320)).max(100).optional(),
  bcc: z.array(z.string().max(320)).max(100).optional(),
  attachments: z.array(z.string().max(500)).max(100).optional().describe('Nombres de los adjuntos'),
  consume: z.boolean(),
}).strict();
export type VerifyApprovalInput = z.infer<typeof verifyApprovalSchema>;

export const verifyApprovalResultSchema = z.object({
  allowed: z.boolean(),
  draftId: z.string().optional(),
  approvalId: z.string().optional(),
  reason: z
    .enum([
      'invalid_recipient',
      'extra_recipients',
      'attachments_unsupported',
      'no_matching_draft',
      'no_valid_approval',
      'approval_expired',
      'already_used',
      // SendGuard (REQ-058): revalidación antes de enviar.
      'content_changed',
      'recipient_changed',
      'approval_outdated',
      'do_not_contact',
      'missing_unsubscribe_line',
      'rate_limited_daily',
      'rate_limited_domain',
      'offer_outdated',
      'offer_closed',
      'already_sent',
      'application_already_sent',
      'mail_account_not_connected',
      'kill_switch',
    ])
    .optional(),
  // ISO 8601: cuándo deja volver a intentarlo un límite de envío.
  retryAfter: z.string().optional(),
});
export type VerifyApprovalResult = z.infer<typeof verifyApprovalResultSchema>;
