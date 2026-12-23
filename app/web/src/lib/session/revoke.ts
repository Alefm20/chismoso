import { apiBaseUrl, clientKeyHeader } from "@/lib/api/base"
import { readSession } from "./token"

/** Cierra la sesión en la API (en todos los dispositivos). False si no se pudo confirmar. */
export async function revokeSession(cookieHeader: string | null): Promise<boolean> {
  const session = await readSession(cookieHeader)
  if (!session) return true
  try {
    const res = await fetch(`${apiBaseUrl()}/auth/logout`, {
      method: "POST",
      headers: { ...clientKeyHeader(), Cookie: session.cookie },
      cache: "no-store",
    })
    // 401: ya estaba cerrada.
    return res.ok || res.status === 401
  } catch {
    return false
  }
}
