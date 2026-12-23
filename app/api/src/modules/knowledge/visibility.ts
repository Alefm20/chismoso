import type { Viewer } from '../../core/context/identity.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';

/** Aún sin decidir por nadie. */
export const TENTATIVE: KnowledgeStatus[] = ['INFERRED', 'PENDING'];

type Where = Prisma.KnowledgeNodeWhereInput;

const PLAN_TYPES = ['Plan', 'PlanOutcome'];
const PLAN_NODE: Where = { OR: [{ type: { in: PLAN_TYPES } }, { refEntityType: 'AgentPlan' }] };
const OTHER_NODE: Where = { type: { notIn: PLAN_TYPES }, OR: [{ refEntityType: null }, { refEntityType: { not: 'AgentPlan' } }] };

/**
 * Nodos del cerebro que ve cada persona. Todo lo que lee el cerebro pasa por aquí, también
 * los recuentos y los dos extremos de cada relación: lo que no se ve, no existe (404).
 * - Planes y sus resultados (DEC-132): quien los pidió y quien tiene ia.aprobar.
 * - Lo que propuso el asistente de otra persona: solo confirmado. Con cerebro.editar se ve
 *   todo en la pantalla, para poder decidirlo; en un chat (`chat`), nunca.
 */
export function visibleNodes(viewer: Viewer, opts: { chat?: boolean } = {}): Where {
  const own: Where = viewer.userId ? { userId: viewer.userId } : { id: { in: [] } };
  const curates = viewer.permissions.has('cerebro.editar') && !opts.chat;
  return {
    OR: [
      viewer.permissions.has('ia.aprobar') ? PLAN_NODE : { AND: [PLAN_NODE, own] },
      curates ? OTHER_NODE : { AND: [OTHER_NODE, { OR: [{ status: 'CONFIRMED' }, { origin: { not: 'AGENT' } }, own] }] },
    ],
  };
}

/** Los que ve cualquiera que pueda ver el cerebro: su texto puede ir a la auditoría. */
export const publicNodes = (tenantId: string): Where => visibleNodes({ tenantId, userId: null, permissions: new Set() });

/** Una relación se ve si se ven sus dos extremos. */
export const visibleEdges = (visible: Where): Prisma.KnowledgeEdgeWhereInput => ({ from: visible, to: visible });
