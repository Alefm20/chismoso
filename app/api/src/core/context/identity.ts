// Por quién se trabaja. En la API sale de la petición; en los trabajadores, del
// registro que procesan (objetivo, plan, evento), nunca de un valor fijo.
import { tenantOf, type RequestCtx } from './request-context.js';

/** Empresa y persona responsable. Sin persona: lo hace el sistema para la empresa. */
export type Who = { tenantId: string; userId: string | null };

/** Además, sus permisos: deciden qué registros de otras personas puede ver. */
export type Viewer = Who & { permissions: ReadonlySet<string> };

/** Persona de una ruta con @RequirePermission. */
export const viewerOf = (ctx: RequestCtx): Viewer & { userId: string } => ({
  tenantId: tenantOf(ctx),
  userId: ctx.userId,
  permissions: ctx.permissions,
});

/**
 * Filtro de planes: cada persona ve los suyos; quien puede aprobar, los de toda su
 * empresa (la empresa la pone siempre RLS).
 */
export const visiblePlans = (v: Viewer) => (v.permissions.has('ia.aprobar') ? {} : { userId: v.userId });

/**
 * Propuestas del asistente que ve cada persona: las suyas; quien puede aprobar, además
 * las pendientes de toda su empresa y las que decidió ella.
 */
export const visibleProposals = (v: Viewer) =>
  v.permissions.has('ia.aprobar') ? { OR: [{ userId: v.userId }, { status: 'PENDING' as const }, { decidedBy: v.userId }] } : { userId: v.userId };

/** Filtro de objetivos: los propios; quien configura la IA, los de toda su empresa. */
export const visibleGoals = (v: Viewer) => (v.permissions.has('ia.configurar') ? {} : { userId: v.userId });

/** Persona de lo que solo es suyo (chat, adjuntos, propuestas). Con null, un filtro enseñaría lo que no es de nadie. */
export function requirePerson(who: Who): string {
  if (!who.userId) throw new Error('Esto es de una persona y no hay ninguna');
  return who.userId;
}
