import { z } from 'zod';

const INTERVIEW_TYPES = ['VIDEO', 'PHONE', 'ONSITE', 'OTHER'] as const;

const isIana = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const timeZone = z.string().trim().min(1).refine(isIana, { message: 'invalid IANA time zone' });
const text = (max: number) => z.string().trim().max(max);

const fields = {
  startsAt: z.string().datetime({ offset: true }),
  timeZone,
  durationMin: z.number().int().min(5).max(720),
  type: z.enum(INTERVIEW_TYPES),
  meetingUrl: z.string().trim().url().max(2000).nullish(),
  address: text(500).nullish(),
  interviewerName: text(200).nullish(),
  interviewerRole: text(200).nullish(),
  interviewerEmail: z.string().trim().email().max(320).nullish(),
  round: text(200).nullish(),
  notes: text(5000).nullish(),
  prepNotes: text(10000).nullish(),
};

export const createInterviewSchema = z.object({
  applicationId: z.string().uuid(),
  ...fields,
  durationMin: fields.durationMin.default(60),
});
export type CreateInterviewInput = z.infer<typeof createInterviewSchema>;

export const updateInterviewSchema = z
  .object(fields)
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: 'at least one field is required' });
export type UpdateInterviewInput = z.infer<typeof updateInterviewSchema>;

export const listInterviewsQuerySchema = z.object({
  scope: z.enum(['upcoming', 'past', 'all']).default('all'),
});
export type ListInterviewsQuery = z.infer<typeof listInterviewsQuerySchema>;

// AC1: sin enlace ni dirección se permite, pero se avisa.
export type InterviewWarning = 'MISSING_MEETING_URL' | 'MISSING_ADDRESS';
export function interviewWarnings(i: {
  type: string;
  meetingUrl?: string | null;
  address?: string | null;
}): InterviewWarning[] {
  if (i.type === 'VIDEO' && !i.meetingUrl) return ['MISSING_MEETING_URL'];
  if (i.type === 'ONSITE' && !i.address) return ['MISSING_ADDRESS'];
  return [];
}

// B5-S2 · AC6: propuestas detectadas desde el correo.
export const listProposalsQuerySchema = z.object({
  status: z.enum(['PENDING', 'CONFIRMED', 'DISCARDED']).default('PENDING'),
});
export type ListProposalsQuery = z.infer<typeof listProposalsQuerySchema>;

// Confirmar = los campos (editados) de una entrevista; applicationId obligatorio.
// allowOtherCompany: confirmar con una candidatura de otra empresa que la del correo.
export const confirmProposalSchema = createInterviewSchema.extend({ allowOtherCompany: z.boolean().optional() });
export type ConfirmProposalInput = z.infer<typeof confirmProposalSchema>;

// B5-S2 · AC8: canal opcional del agradecimiento.
export const thankYouSchema = z.object({ recipientChannelId: z.string().uuid().optional() });
export type ThankYouInput = z.infer<typeof thankYouSchema>;
