import type { RequestCtx } from '../../core/context/request-context.js';
import { tenantOf } from '../../core/context/request-context.js';
import { conflict, notFound } from '../../core/errors/app-error.js';
import type { TenantDb } from '../../core/prisma/tenant-db.js';
import { AGENT_SESSION_PREFIX } from './proposals/agent-session.js';
import { RETIRED_SCOPE, sessionScope } from './scopes/scope-registry.js';

/**
 * Conversación de la que nace un plan o una propuesta. El asistente solo propone desde
 * la suya, la que dice su token; `asked` es la que manda el cuerpo de la petición. Una
 * ajena, inexistente o de una pantalla retirada se rechaza. Sin ninguna: ámbito «agent».
 */
export async function conversationFor(db: TenantDb, ctx: RequestCtx, asked?: string): Promise<{ scope: string; sessionId?: string }> {
  const own = ctx.agent?.sessionId;
  if (own && asked && asked !== own) throw notFound('conversación no encontrada');
  // Un paso de un plan o una ejecución programada: no hay chat que leer.
  if (own?.startsWith(AGENT_SESSION_PREFIX)) return { scope: ctx.agent!.scope, sessionId: own };
  const id = own ?? asked;
  if (!id) return { scope: 'agent' };
  const row = await db.run(tenantOf(ctx), (tx) => tx.assistantSession.findFirst({ where: { id, userId: ctx.userId }, select: { scope: true } }));
  if (!row) throw notFound('conversación no encontrada');
  if (sessionScope(row.scope) === RETIRED_SCOPE) {
    throw conflict('SESSION_RETIRED', 'Esta conversación es de una pantalla que ya no existe: abre una nueva para proponer algo');
  }
  return { scope: row.scope, sessionId: id };
}
