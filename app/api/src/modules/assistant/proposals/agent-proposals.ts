import type { AuditService } from '../../../core/audit/audit.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../core/prisma/prisma.service.js';
import { COMPANY_CATEGORY_KEYS } from '../../sources/connectors/companies/company-categories.js';
import { AGENT_SESSION_PREFIX } from './agent-session.js';
import { proposalAction, type ProposalActionName, type ProposalContext } from './proposal-actions.js';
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// null = esta sugerencia no tiene acción interna (correo, candidatura, CV, otra):
// se queda como sugerencia, sin ejecutarse.
export function suggestionToProposal(s: SuggestionLike): { tool: ProposalActionName; params: Record<string, unknown> } | null {
  const refs = s.refs ?? {};
  switch (s.type) {
    case 'create_company_target':
      return UUID.test(refs.companyId ?? '') ? { tool: 'create_company_target', params: { companyId: refs.companyId, ...(s.reason ? { reason: s.reason.slice(0, 2000) } : {}) } } : null;
    case 'enrich_company':
      return UUID.test(refs.companyId ?? '') ? { tool: 'enrich_company', params: { companyId: refs.companyId } } : null;
    case 'trigger_search':
      return UUID.test(refs.searchDefinitionId ?? '') ? { tool: 'trigger_search', params: { searchDefinitionId: refs.searchDefinitionId } } : null;
    case 'run_osm_search': {
      const categories = (refs.categories ?? '').split(',').map((c) => c.trim()).filter(Boolean);
      const valid = categories.length > 0 && categories.every((c) => (COMPANY_CATEGORY_KEYS as readonly string[]).includes(c));
      return refs.zone && valid ? { tool: 'run_osm_search', params: { categories, zone: refs.zone } } : null;
    }
    default:
      return null;
  }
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
