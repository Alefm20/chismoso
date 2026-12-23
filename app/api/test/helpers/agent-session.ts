// Lo que recibe el plugin: un token firmado para una ejecución en marcha.
import { randomUUID } from 'node:crypto';
import { agentTokenSecret, signAgentToken, type AgentClaims } from '../../src/core/auth/agent-token.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { pluginKey } from '../auth/helpers.js';

const MINUTE = 60_000;

/**
 * Conversación de esa persona con una respuesta en curso y las cabeceras con las que
 * su plugin llama a la API. `over` cambia lo que dice el token, para probar los falsos.
 */
export async function agentSession(
  owner: PrismaClient,
  person: { id: string },
  tenantId: string,
  opts: { scope?: string; ttlMs?: number; secret?: string; over?: Partial<AgentClaims> } = {},
) {
  const scope = opts.scope ?? 'agent';
  const session = await owner.assistantSession.create({ data: { tenantId, userId: person.id, scope, title: 'Prueba', context: {}, status: 'RUNNING' } });
  const message = await owner.assistantMessage.create({ data: { tenantId, sessionId: session.id, role: 'USER', content: 'hola' } });
  const user = await owner.user.findUniqueOrThrow({ where: { id: person.id } });
  const member = await owner.membership.findFirstOrThrow({ where: { userId: person.id, tenantId } });
  const claims: AgentClaims = { userId: person.id, tenantId, sessionId: session.id, scope, runId: message.id, roleId: member.roleId, sv: user.sessionVersion, ...opts.over };
  const token = await signAgentToken(claims, opts.secret ?? agentTokenSecret(process.env), opts.ttlMs ?? 5 * MINUTE);
  return { sessionId: session.id, runId: message.id, claims, token, headers: agentHeaders(token) };
}

export const agentHeaders = (token: string) => ({ 'x-client-key': pluginKey(), authorization: `Bearer ${token}` });
export const otherId = () => randomUUID();
