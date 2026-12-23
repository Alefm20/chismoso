// Qué permiso hace falta para ver cada aviso: el de la pantalla de lo que cuenta. Se
// aplica a los de toda la empresa y a los propios: quien pierde un permiso deja de ver
// también los avisos que ya tenía.
import type { PermissionKey } from '../../core/auth/permission-registry.js';
import type { NotificationKind, Prisma } from '../../generated/prisma/client.js';

const BY_KIND: Record<Exclude<NotificationKind, 'RUN_FAILED'>, PermissionKey> = {
  APPROVAL_PENDING: 'ia.usar',
  PROPOSAL_PENDING: 'ia.usar',
  BUDGET_EXHAUSTED: 'ia.usar',
  GOAL_COMPLETED: 'ia.usar',
  KILL_SWITCH: 'ia.usar',
  CHANNEL_BROKEN: 'canales.ver',
  RECIPE_PENDING: 'estrategias.ver',
  PRICE_CHANGED: 'ofertas.ver',
  PASSWORD_RESET_REQUESTED: 'usuarios.gestionar',
};

/** RUN_FAILED lo usan varias pantallas: manda de qué es. Uno de otro tipo lo ve quien ve avisos. */
const FAILED_BY_ENTITY: Record<string, PermissionKey> = {
  source_channel: 'canales.ver',
  Collection: 'canales.ver',
  store_sync_run: 'tienda.ver',
  // Tasa antigua: solo a quien puede registrar otra.
  exchange_rate_series: 'tasas.editar',
  AgentRun: 'ia.usar',
  AgentGoal: 'ia.usar',
  AgentPlan: 'ia.usar',
};

/** Filtro de los avisos cuyo contenido puede ver quien tiene `permissions`. */
export function audience(permissions: ReadonlySet<string>): Prisma.NotificationWhereInput {
  const kinds = (Object.keys(BY_KIND) as (keyof typeof BY_KIND)[]).filter((k) => permissions.has(BY_KIND[k]));
  const hidden = Object.keys(FAILED_BY_ENTITY).filter((e) => !permissions.has(FAILED_BY_ENTITY[e]));
  // Con notIn, SQL descarta también los que no dicen de qué son: se piden aparte.
  return { OR: [{ kind: { in: kinds } }, { kind: 'RUN_FAILED', OR: [{ entityType: null }, { entityType: { notIn: hidden } }] }] };
}
