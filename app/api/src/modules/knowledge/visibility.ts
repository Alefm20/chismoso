import type { Viewer } from '../../core/context/identity.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';

/** Aún sin decidir por nadie. */
export const TENTATIVE: KnowledgeStatus[] = ['INFERRED', 'PENDING'];

type Where = Prisma.KnowledgeNodeWhereInput;

/**
 * Nodos del cerebro que ve cada persona. Todo lo que lee el cerebro pasa por aquí, también
 * los recuentos y los dos extremos de cada relación: lo que no se ve, no existe (404).
 * - Lo que propuso el asistente de otra persona: solo confirmado. Con cerebro.editar se ve
 *   todo en la pantalla, para poder decidirlo; en un chat (`chat`), nunca.
 */
export function visibleNodes(viewer: Viewer, opts: { chat?: boolean } = {}): Where {
  const own: Where = viewer.userId ? { userId: viewer.userId } : { id: { in: [] } };
  const curates = viewer.permissions.has('cerebro.editar') && !opts.chat;
  return curates ? {} : { OR: [{ status: 'CONFIRMED' }, { origin: { not: 'AGENT' } }, own] };
}

/** Los que ve cualquiera que pueda ver el cerebro: su texto puede ir a la auditoría. */
export const publicNodes = (tenantId: string): Where => visibleNodes({ tenantId, userId: null, permissions: new Set() });

/** Una relación se ve si se ven sus dos extremos. */
export const visibleEdges = (visible: Where): Prisma.KnowledgeEdgeWhereInput => ({ from: visible, to: visible });
