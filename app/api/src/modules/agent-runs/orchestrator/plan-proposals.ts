import type { AuditService } from '../../../core/audit/audit.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { Who } from '../../../core/context/identity.js';
import type { TenantDb } from '../../../core/prisma/tenant-db.js';
import { PLAN_SESSION_PREFIX } from '../../assistant/proposals/agent-session.js';
import { proposalAction, type ProposalContext } from '../../assistant/proposals/proposal-actions.js';
import { proposalHash, PROPOSAL_TTL_MS } from '../../assistant/proposals/proposals.service.js';

export const MAX_PROPOSALS_PER_PLAN = 10;
// Lo que un subagente declara fuera de alcance no se ejecuta: pasa a ActionProposal
// PENDING (misma mecánica que agent-proposals: 24 h, hash, deduplicada). Sin acciones
// destructivas y con un tope por plan; lo descartado se registra en el log.
export async function createOutOfScopeProposals(
  deps: { db: TenantDb; audit: AuditService; log?: (message: string) => void },
  // La persona por la que actúa el plan: las propuestas son suyas.
  who: Who,
  planId: string,
  stepOrder: number,
  items: { tool: string; params: Record<string, unknown>; reason: string }[],
) {
  const { db, audit } = deps;
  const log = deps.log ?? (() => undefined);
  const sessionId = `${PLAN_SESSION_PREFIX}${planId}`;
  const ctx: ProposalContext = { db, who: { ...who, permissions: new Set() }, sessionId, fromAgentRun: true };
  const created: string[] = [];
  let total = await db.run(who.tenantId, (tx) => tx.actionProposal.count({ where: { sessionId } }));
  for (const item of items) {
    const drop = (why: string) => log(`plan ${planId} paso ${stepOrder}: propuesta ${item.tool} descartada (${why})`);
    // Las mismas que el agente autónomo puede sugerir.
    const action = proposalAction(item.tool);
    if (!action?.suggestedByAgent) {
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
    const duplicate = await db.run(who.tenantId, (tx) =>
      tx.actionProposal.findFirst({ where: { hash, userId: who.userId, status: 'PENDING', expiresAt: { gt: now } }, select: { id: true } }),
    );
    if (duplicate) {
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
    const { summary, risk } = prepared;
    const row = await db.run(who.tenantId, async (tx) => {
      const proposal = await tx.actionProposal.create({
        data: { userId: who.userId, sessionId, tool: item.tool, params: parsed.data as Prisma.InputJsonValue, summary, risk, hash, expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS) },
      });
      await audit.record({
        tenantId: who.tenantId,
        userId: who.userId,
        actorType: 'AGENT',
        actorId: 'plan-orchestrator',
        sessionId,
        action: 'assistant.proposal.created',
        entityType: 'ActionProposal',
        entityId: proposal.id,
        after: { tool: proposal.tool, risk: proposal.risk, planId, stepOrder, origin: 'AGENT_PLAN' },
      }, tx);
      return proposal;
    });
    total++;
    created.push(row.id);
  }
  return created;
}
