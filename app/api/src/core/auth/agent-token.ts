// Token con el que el plugin del asistente llama a la API en nombre de una persona.
// Lo firma el servidor para UNA ejecución de Claude (una respuesta del chat, un paso
// de un plan o una ejecución programada) y dura lo que ese proceso puede durar.
// Es un JWT cifrado con la misma librería que la sesión, pero con otra clave y otro
// salt: ni una cookie vale como token ni un token como cookie.
// No lleva permisos: AgentAuth los lee de la base en cada petición.
import { createHmac } from 'node:crypto';
import { decode, encode } from '@auth/core/jwt';
import { requireAuthSecret } from './session-token.js';

/** Conversación de lo que corre sin chat: `agent-run:<ejecución>` o `agent-run:plan:<plan>`. */
export const AGENT_SESSION_PREFIX = 'agent-run:';
export const PLAN_SESSION_PREFIX = `${AGENT_SESSION_PREFIX}plan:`;

const SALT = 'chismoso.agent-token.v1';
/** Otro salt: el token de solo contar búsquedas no se descifra como token completo, ni al revés. */
const SEARCH_SALT = 'chismoso.search-token.v1';
const MIN_SECRET = 32;

export type AgentClaims = {
  userId: string;
  tenantId: string;
  /** Conversación (uuid) o, sin chat, `agent-run:…`. */
  sessionId: string;
  /** Pantalla desde la que trabaja. */
  scope: string;
  /** La ejecución a la que sirve: mensaje de la persona, paso del plan o ejecución programada. */
  runId: string;
  /** Rol y versión de sesión al firmarlo: si cambian, el token deja de valer. */
  roleId: string;
  sv: number;
};

/** AGENT_TOKEN_SECRET o, sin ella, una derivada de AUTH_SECRET. Nunca la misma que la de la cookie. */
export function agentTokenSecret(env: { AUTH_SECRET?: string; AGENT_TOKEN_SECRET?: string }): string {
  const own = env.AGENT_TOKEN_SECRET;
  if (!own) return createHmac('sha256', requireAuthSecret(env.AUTH_SECRET)).update(SALT).digest('base64url');
  if (own.length < MIN_SECRET) throw new Error(`AGENT_TOKEN_SECRET tiene menos de ${MIN_SECRET} caracteres`);
  if (own === env.AUTH_SECRET) throw new Error('AGENT_TOKEN_SECRET debe ser distinta de AUTH_SECRET');
  return own;
}

const sign = (claims: AgentClaims, secret: string, ttlMs: number, salt: string) => encode({ token: { ...claims }, secret, salt, maxAge: Math.ceil(ttlMs / 1000) });

export const signAgentToken = (claims: AgentClaims, secret: string, ttlMs: number): Promise<string> => sign(claims, secret, ttlMs, SALT);

/** Para una ejecución con web y sin tools: solo vale en las rutas con @AcceptsSearchToken. */
export const signSearchToken = (claims: AgentClaims, secret: string, ttlMs: number): Promise<string> => sign(claims, secret, ttlMs, SEARCH_SALT);

const TEXT_CLAIMS = ['userId', 'tenantId', 'sessionId', 'scope', 'runId', 'roleId'] as const;

/** Lo que dice el token, o null si está caducado, alterado o firmado con otra clave. */
export const readAgentToken = (token: string, secret: string): Promise<AgentClaims | null> => read(token, secret, SALT);
export const readSearchToken = (token: string, secret: string): Promise<AgentClaims | null> => read(token, secret, SEARCH_SALT);

async function read(token: string, secret: string, salt: string): Promise<AgentClaims | null> {
  try {
    const payload = (await decode({ token, secret, salt })) as Record<string, unknown> | null;
    if (!payload || !Number.isInteger(payload.sv)) return null;
    // La librería deja 15 s de margen al caducar; aquí, ninguno.
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
    if (TEXT_CLAIMS.some((k) => typeof payload[k] !== 'string' || !payload[k])) return null;
    const text = Object.fromEntries(TEXT_CLAIMS.map((k) => [k, payload[k]])) as Omit<AgentClaims, 'sv'>;
    return { ...text, sv: payload.sv as number };
  } catch {
    return null;
  }
}
