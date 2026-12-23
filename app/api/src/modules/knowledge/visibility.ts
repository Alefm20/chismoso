import type { Viewer } from '../../core/context/identity.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { KnowledgeStatus } from '../../generated/prisma/enums.js';

/** Aún sin decidir por nadie. */
export const TENTATIVE: KnowledgeStatus[] = ['INFERRED', 'PENDING'];

type Where = Prisma.KnowledgeNodeWhereInput;

// Las decisiones siguen a los planes: quien las pidió y quien tiene ia.aprobar.
const PLAN_TYPES = ['Plan', 'PlanOutcome', 'PLAN', 'DECISION'];
// Lo del mercado pide además el permiso de la pantalla de la que sale.
const TYPE_PERMISSION: Record<string, string> = {
  COMPETITOR: 'competidores.ver',
  PRODUCT: 'catalogo.ver',
  CATEGORY: 'catalogo.ver',
  BRAND: 'catalogo.ver',
  MARKET: 'catalogo.ver',
  CHANNEL: 'canales.ver',
  RECIPE: 'canales.ver',
  TREND: 'estudio.ver',
  REPORT: 'estudio.ver',
};
// Un cambio de precio es de una oferta o de nuestra tienda.
const PRICE_PERMISSION: Record<string, string> = { Offer: 'ofertas.ver', StoreProduct: 'tienda.ver' };
const PLAN_NODE: Where = { OR: [{ type: { in: PLAN_TYPES } }, { refEntityType: 'AgentPlan' }] };
const OTHER_NODE: Where = { type: { notIn: PLAN_TYPES }, OR: [{ refEntityType: null }, { refEntityType: { not: 'AgentPlan' } }] };

/**
 * Nodos del cerebro que ve cada persona. Todo lo que lee el cerebro pasa por aquí, también
 * los recuentos y los dos extremos de cada relación: lo que no se ve, no existe (404).
 * - Planes y sus resultados (DEC-132): quien los pidió y quien tiene ia.aprobar.
 * - Lo que propuso el asistente de otra persona: solo confirmado. Con cerebro.editar se ve
 *   todo en la pantalla, para poder decidirlo; en un chat (`chat`), nunca.
 * - Conversaciones: solo su persona, ni siquiera quien aprueba o cura.
 * - Mercado: quien tiene el permiso de la pantalla de la que sale el dato.
 */
export function visibleNodes(viewer: Viewer, opts: { chat?: boolean } = {}): Where {
  const own: Where = viewer.userId ? { userId: viewer.userId } : { id: { in: [] } };
  const curates = viewer.permissions.has('cerebro.editar') && !opts.chat;
  const lacks = (map: Record<string, string>) => Object.keys(map).filter((k) => !viewer.permissions.has(map[k]));
  return {
    NOT: [
      { type: { in: lacks(TYPE_PERMISSION) } },
      { type: 'PRICE_EVENT', refEntityType: { in: lacks(PRICE_PERMISSION) } },
      { type: 'CONVERSATION', NOT: own },
    ],
    OR: [
      viewer.permissions.has('ia.aprobar') ? PLAN_NODE : { AND: [PLAN_NODE, own] },
      curates ? OTHER_NODE : { AND: [OTHER_NODE, { OR: [{ status: 'CONFIRMED' }, { origin: { not: 'AGENT' } }, own] }] },
    ],
  };
}

/** Los que ve cualquiera que pueda ver el cerebro: su texto puede ir a la auditoría. */
export const publicNodes = (tenantId: string): Where => visibleNodes({ tenantId, userId: null, permissions: new Set() });

/** Qué ofrece cada competencia se sabe por sus ofertas: sin ofertas.ver, esa relación no sale. */
export const visibleRelations = (viewer: Viewer): Prisma.KnowledgeEdgeWhereInput => (viewer.permissions.has('ofertas.ver') ? {} : { relation: { not: 'OFFERS' } });

/** Una relación se ve si se ven sus dos extremos. */
export const visibleEdges = (viewer: Viewer, visible: Where): Prisma.KnowledgeEdgeWhereInput => ({ from: visible, to: visible, ...visibleRelations(viewer) });
