// Sesión de Auth.js (next-auth v5, estrategia JWT) verificada en la API.
// La cookie es un JWE cifrado con AUTH_SECRET; el salt es el nombre de la
// cookie (documentación oficial de Auth.js, `decode` de @auth/core/jwt).
// `decode` rechaza tokens caducados (exp) o cifrados con otra clave.
import { decode } from '@auth/core/jwt';

export const SESSION_COOKIE = 'authjs.session-token';
export const SECURE_SESSION_COOKIE = '__Secure-authjs.session-token';
/** Versión del contenido del token; la web la fija en el callback jwt. */
export const SESSION_TOKEN_VERSION = 1;

/** userId, versión del contenido del token y versión de sesión del usuario (user.session_version). */
export type SessionClaims = { userId: string; v: number; sv: number };

/** Con la web en https, Auth.js usa la cookie __Secure-; con http, la normal. */
export function isSecureOrigin(webOrigin: string | undefined): boolean {
  return typeof webOrigin === 'string' && webOrigin.startsWith('https://');
}

/** Un secreto vacío o corto permitiría falsificar sesiones: sin uno bueno no se verifica ninguna. */
export function requireAuthSecret(secret: string | undefined): string {
  if (!secret || secret.length < 32) throw new Error('AUTH_SECRET falta o tiene menos de 32 caracteres');
  return secret;
}

function parseCookies(header: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (!out.has(name)) out.set(name, part.slice(i + 1).trim());
  }
  return out;
}

/** La cookie de sesión de la petición: solo la que corresponde al esquema de WEB_ORIGIN. */
export function readSessionCookie(header: string | undefined, secure: boolean): { name: string; value: string } | null {
  if (!header) return null;
  const name = secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
  const value = parseCookies(header).get(name);
  if (!value) return null;
  try {
    return { name, value: decodeURIComponent(value) };
  } catch {
    return null;
  }
}

export async function decodeSession(token: string, secret: string, cookieName: string): Promise<SessionClaims | null> {
  try {
    const payload = await decode({ token, secret, salt: cookieName });
    if (!payload || typeof payload.userId !== 'string' || payload.v !== SESSION_TOKEN_VERSION) return null;
    if (typeof payload.sv !== 'number' || !Number.isInteger(payload.sv)) return null;
    return { userId: payload.userId, v: payload.v, sv: payload.sv };
  } catch {
    return null;
  }
}
