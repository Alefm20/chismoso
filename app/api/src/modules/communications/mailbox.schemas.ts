import { z } from 'zod';

// Cursor opaco (keyset): base64url de {t: ISO|null, id}. El cliente solo lo
// reenvía tal cual; nunca debe construirlo.
const cursor = z.string().min(1).max(500).optional();
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const listMailContactsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  filter: z.enum(['all', 'unread', 'pending']).default('all'),
  cursor,
  limit,
});
export type ListMailContactsQuery = z.infer<typeof listMailContactsQuerySchema>;

export const listMailMessagesQuerySchema = z.object({ cursor, limit });
export type ListMailMessagesQuery = z.infer<typeof listMailMessagesQuerySchema>;

export const markReadSchema = z.object({ read: z.boolean() });
export type MarkReadInput = z.infer<typeof markReadSchema>;

// ---- Respuestas (solo documentación OpenAPI, DEC-027) ----

const isoDate = z.string().describe('ISO 8601');
const direction = z.enum(['INBOUND', 'OUTBOUND']);
const sentVia = z.enum(['BACKEND', 'MCP', 'MANUAL_GMAIL']).nullable();

export const mailContactItemSchema = z.object({
  id: z.string(),
  email: z.string(),
  companyId: z.string().nullable(),
  companyName: z.string().nullable(),
  contactChannelId: z.string().nullable(),
  personName: z.string().nullable(),
  role: z.string().nullable(),
  lastMessageAt: isoDate.nullable(),
  unreadCount: z.number().int(),
  lastMessage: z
    .object({ subject: z.string(), snippet: z.string(), direction, sentAt: isoDate })
    .nullable(),
  pendingDrafts: z.number().int().describe('OutreachDraft en DRAFT o PENDING_APPROVAL de su ContactChannel'),
});

export const mailContactsPageSchema = z.object({
  items: z.array(mailContactItemSchema),
  nextCursor: z.string().nullable(),
});

export const mailContactDetailSchema = mailContactItemSchema.extend({
  company: z
    .object({ id: z.string(), name: z.string(), domain: z.string().nullable(), website: z.string().nullable() })
    .nullable(),
});

export const mailMessageSummarySchema = z.object({
  id: z.string(),
  direction,
  sentVia,
  subject: z.string(),
  snippet: z.string(),
  fromAddress: z.string(),
  toAddresses: z.array(z.string()),
  sentAt: isoDate,
  readAt: isoDate.nullable(),
  gmailThreadId: z.string(),
  draftId: z.string().nullable(),
  hasAttachments: z.boolean(),
});

export const mailMessagesPageSchema = z.object({
  items: z.array(mailMessageSummarySchema),
  nextCursor: z.string().nullable(),
});

export const mailMessageDetailSchema = mailMessageSummarySchema.extend({
  contactId: z.string(),
  bodyText: z.string(),
  bodyHtml: z
    .string()
    .nullable()
    .describe(
      'HTML tal cual llegó de Gmail, SIN sanear. El cliente DEBE sanearlo y/o aislarlo (iframe sandbox) antes de renderizarlo.',
    ),
  attachmentNames: z.array(z.string()),
  thread: z.array(mailMessageSummarySchema).describe('Mensajes del mismo gmailThreadId y contacto, orden sentAt asc'),
});

export const mailSyncResultSchema = z.object({
  status: z.enum(['COMPLETED', 'SKIPPED', 'EXPIRED']),
  mode: z.enum(['FULL', 'INCREMENTAL']).optional(),
  reason: z.string().optional(),
  fetched: z.number().int().optional(),
  stored: z.number().int().optional(),
  ignored: z.number().int().optional(),
  events: z.number().int().optional(),
  errors: z.number().int().optional(),
});
