// Lectura de la cookie de sesión de Auth.js, sin renovarla. Aquí solo se comprueba que
// la firmamos nosotros y no ha caducado; si la persona sigue activa y si la sesión se
// cerró lo decide la API en cada petición.
import { decode } from "@auth/core/jwt"

export const SESSION_TOKEN_VERSION = 1

/** Con la web en https, la cookie es __Secure-. Debe coincidir con WEB_ORIGIN de la API. */
export const isSecureSite = () => (process.env.AUTH_URL ?? "").startsWith("https://")

export const sessionCookieName = () => (isSecureSite() ? "__Secure-authjs.session-token" : "authjs.session-token")

export type Session = {
  userId: string
  /** `nombre=valor` de la cookie de sesión, para reenviarla a la API. Nada más. */
  cookie: string
}

function authSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (!secret || secret.length < 32) throw new Error("AUTH_SECRET falta o tiene menos de 32 caracteres")
  return secret
}

function cookieValue(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const i = part.indexOf("=")
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return null
}

/** La sesión de una cabecera Cookie, o null si no hay una válida. */
export async function readSession(cookieHeader: string | null | undefined): Promise<Session | null> {
  const name = sessionCookieName()
  const value = cookieHeader ? cookieValue(cookieHeader, name) : null
  if (!value) return null
  const secret = authSecret()
  try {
    const claims = await decode({ token: decodeURIComponent(value), secret, salt: name })
    if (typeof claims?.userId !== "string" || claims.v !== SESSION_TOKEN_VERSION || !Number.isInteger(claims.sv)) return null
    return { userId: claims.userId, cookie: `${name}=${value}` }
  } catch {
    return null
  }
}
