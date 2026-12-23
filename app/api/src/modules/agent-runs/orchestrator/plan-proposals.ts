import type { AuditService } from '../../../core/audit/audit.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../core/prisma/prisma.service.js';
import { AGENT_SESSION_PREFIX } from '../../assistant/proposals/agent-session.js';
import { proposalAction, type ProposalContext } from '../../assistant/proposals/proposal-actions.js';
import { proposalHash, PROPOSAL_TTL_MS } from '../../assistant/proposals/proposals.service.js';

export const MAX_PROPOSALS_PER_PLAN = 10;
// Acciones cuyo `prepare` solo necesita Prisma (las mismas que el agente autónomo puede sugerir).
const PLAN_PROPOSAL_TOOLS = ['create_company_target', 'enrich_company', 'trigger_search', 'run_osm_search'];

// Servicios que el worker no tiene: si una acción los pidiera, falla en vez de actuar a medias.
function unavailable<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get() {
      throw new Error(`${name} no está disponible en el worker de planes`);
    },
  });
}

// Lo que un subagente declara fuera de alcance no se ejecuta: pasa a ActionProposal
// PENDING (misma mecánica que agent-proposals: 24 h, hash, deduplicada). Sin acciones
// destructivas y con un tope por plan; lo descartado se registra en el log.
export async function createOutOfScopeProposals(
  deps: { prisma: PrismaService; audit: AuditService; log?: (message: string) => void },
  planId: string,
  stepOrder: number,
  items: { tool: string; params: Record<string, unknown>; reason: string }[],
) {
  const { prisma, audit } = deps;
  const log = deps.log ?? (() => undefined);
  const sessionId = `${AGENT_SESSION_PREFIX}plan:${planId}`;
  const ctx: ProposalContext = {
    prisma,
    profile: unavailable('profile'),
    resumes: unavailable('resumes'),
    attachments: unavailable('attachments'),
    sessionId,
    fromAgentRun: true,
  };
  const created: string[] = [];
  let total = await prisma.actionProposal.count({ where: { sessionId } });
  for (const item of items) {
    const drop = (why: string) => log(`plan ${planId} paso ${stepOrder}: propuesta ${item.tool} descartada (${why})`);
    const action = PLAN_PROPOSAL_TOOLS.includes(item.tool) ? proposalAction(item.tool) : undefined;
    if (!action) {
      drop('acción no permitida a un subagente');
      continue;
    }
    const parsed = action.schema.safeParse(item.params);
    if (!parsed.success) {
      drop('parámetros inválidos');
      continue;
    }
    if (total >= MAX_PROPOSALS_PER_PLAN) {
      drop(`tope de ${MAX_PROPOSALS_PER_PLAN} propuestas por plan`);
      continue;
    }
    const hash = proposalHash(item.tool, parsed.data);
    const now = new Date();
    if (await prisma.actionProposal.findFirst({ where: { hash, status: 'PENDING', expiresAt: { gt: now } }, select: { id: true } })) {
      drop('duplicada');
      continue;
    }
    let prepared;
    try {
      prepared = await action.prepare(parsed.data, ctx);
    } catch (err) {
      drop(`no se pudo preparar: ${(err as Error).message}`);
      continue;
    }
    if (prepared.risk === 'destructive') {
      drop('riesgo destructive');
      continue;
    }
    const row = await prisma.actionProposal.create({
      data: { sessionId, tool: item.tool, params: parsed.data as Prisma.InputJsonValue, summary: prepared.summary, risk: prepared.risk, hash, expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS) },
    });
    total++;
    await audit.record({
      actorType: 'AGENT',
      actorId: 'plan-orchestrator',
      action: 'assistant.proposal.created',
      entityType: 'ActionProposal',
      entityId: row.id,
      after: { tool: row.tool, summary: row.summary, risk: row.risk, planId, stepOrder, reason: item.reason.slice(0, 500), origin: 'AGENT_PLAN' },
    });
    created.push(row.id);
  }
  return created;
}
