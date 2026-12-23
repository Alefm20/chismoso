import { z } from 'zod';
import { PROPOSAL_ACTION_NAMES } from './proposal-actions.js';

export const createProposalSchema = z
  .object({
    tool: z.enum(PROPOSAL_ACTION_NAMES),
    // Se valida con el esquema de la acción elegida (proposals.service).
    params: z.record(z.string(), z.unknown()),
    sessionId: z.string().uuid().optional(),
  })
  .strict();
export type CreateProposalInput = z.infer<typeof createProposalSchema>;

export const listProposalsQuerySchema = z.object({
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'FAILED']).optional(),
});
export type ListProposalsQuery = z.infer<typeof listProposalsQuerySchema>;
