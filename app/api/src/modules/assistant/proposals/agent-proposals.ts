import type { AuditService } from '../../../core/audit/audit.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../core/prisma/prisma.service.js';
import { AGENT_SESSION_PREFIX } from './agent-session.js';
import { proposalAction, type ProposalContext } from './proposal-actions.js';
import { proposalHash, PROPOSAL_TTL_MS } from './proposals.service.js';

// AC11 · DEC-103. Lo que el agente autónomo sugiere no se ejecuta: cada
// sugerencia con acción interna se convierte en una ActionProposal PENDING
// (24 h, un uso, hash) que la persona confirma o rechaza junto a las del chat.

interface SuggestionLike {
  type: string;
  title: string;
  reason?: string;
  refs?: Record<string, string>;
}

// null = esta sugerencia no tiene acción interna que el agente pueda pedir: se
// queda como sugerencia, sin ejecutarse. Los `refs` los valida el esquema de la acción.
export function suggestionToProposal(s: SuggestionLike): { tool: string; params: Record<string, unknown> } | null {
  return proposalAction(s.type)?.suggestedByAgent ? { tool: s.type, params: { ...s.refs } } : null;
}

export interface AgentProposalDeps {
  prisma: PrismaService;
  audit: AuditService;
}

export interface AgentProposalResult {
  index: number;
  proposalId: string;
  created: boolean;
}

export async function createAgentProposals(deps: AgentProposalDeps, runId: string, suggestions: SuggestionLike[]): Promise<AgentProposalResult[]> {
  const { prisma, audit } = deps;
  const out: AgentProposalResult[] = [];
  for (const [index, suggestion] of suggestions.entries()) {
    const mapped = suggestionToProposal(suggestion);
    const action = mapped && proposalAction(mapped.tool);
    if (!mapped || !action) continue;
    const parsed = action.schema.safeParse(mapped.params);
    if (!parsed.success) continue;
    const hash = proposalHash(mapped.tool, parsed.data);
    const now = new Date();
    // Deduplicación: la misma acción (tool+params) no se propone dos veces mientras esté pendiente y vigente.
    const existing = await prisma.actionProposal.findFirst({ where: { hash, status: 'PENDING', expiresAt: { gt: now } }, select: { id: true } });
    if (existing) {
      out.push({ index, proposalId: existing.id, created: false });
      continue;
    }
    let prepared;
    try {
      prepared = await action.prepare(parsed.data, { prisma } as ProposalContext);
    } catch {
      continue; // el dato ya no existe o no vale: sin propuesta, la sugerencia sigue visible
    }
    const row = await prisma.actionProposal.create({
      data: {
        sessionId: `${AGENT_SESSION_PREFIX}${runId}`,
        tool: mapped.tool,
        params: parsed.data as Prisma.InputJsonValue,
        summary: prepared.summary,
        risk: prepared.risk,
        hash,
        expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS),
      },
    });
    await audit.record({
      actorType: 'AGENT',
      actorId: 'agent-runner',
      action: 'assistant.proposal.created',
      entityType: 'ActionProposal',
      entityId: row.id,
      after: { tool: row.tool, summary: row.summary, risk: row.risk, runId, origin: 'AGENT' },
    });
    // Sin notificación por propuesta: el run emite una sola, agregada (agent-runs.service).
    out.push({ index, proposalId: row.id, created: true });
  }
  return out;
}
