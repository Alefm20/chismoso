import { isIP } from "node:net"

/**
 * IP del navegador para el límite de intentos de login. X-Forwarded-For lo puede escribir
 * cualquiera: solo se usa si hay un proxy nuestro delante (TRUSTED_PROXY=1), y de la
 * cadena, la última, que es la que añade él. Si no, no se manda ninguna.
 */
export function clientIp(request: Request, trustedProxy = process.env.TRUSTED_PROXY === "1"): string | undefined {
  if (!trustedProxy) return undefined
  const last = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
  return last && isIP(last) ? last : undefined
}
