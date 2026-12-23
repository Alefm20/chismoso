import { headers } from "next/headers"
import { redirect } from "next/navigation"
import createClient from "openapi-fetch"
import { readSession } from "@/lib/session/token"
import { ApiError, toApiError } from "./api-errors"
import { apiBaseUrl, clientKeyHeader } from "./base"
import type { paths } from "./schema"

export { ApiError }

// DEC-010: solo para Server Components y Server Actions, nunca desde el navegador. No hay
// un cliente compartido a propósito: cada petición crea el suyo con la cookie de su
// persona, y nada se guarda en caché. No usar dentro de "use cache".

export const LOGIN_EXPIRED = "/login?caducada=1"

async function sessionHeaders() {
  const session = await readSession((await headers()).get("cookie"))
  if (!session) redirect(LOGIN_EXPIRED)
  return { ...clientKeyHeader(), Cookie: session.cookie }
}

/** Cliente tipado con la sesión de esta petición. Sin sesión, o si la API la rechaza (401), lleva a /login. */
export async function getApi() {
  const api = createClient<paths>({ baseUrl: apiBaseUrl(), headers: await sessionHeaders(), cache: "no-store" })
  api.use({
    onResponse({ response }) {
      if (response.status === 401) redirect(LOGIN_EXPIRED)
    },
  })
  return api
}

/** Lo mismo para las rutas que OpenAPI no describe: devuelve el JSON o lanza ApiError. */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...(await sessionHeaders()) },
    cache: "no-store",
  })
  if (res.status === 401) redirect(LOGIN_EXPIRED)
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // cuerpo no JSON: queda el texto del estado
  }
  if (!res.ok) throw toApiError(res.status, body, res.statusText)
  return body as T
}

/** Solo para las rutas públicas de /auth (recuperar, invitación): va sin sesión. */
export const publicApi = () => createClient<paths>({ baseUrl: apiBaseUrl(), headers: clientKeyHeader(), cache: "no-store" })

// openapi-fetch devuelve { data, error } en vez de lanzar; esto homogeniza
// el camino feliz: el dato o una excepción legible.
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error !== undefined) throw toApiError(result.response.status, result.error, result.response.statusText)
  if (result.data === undefined) throw new ApiError(result.response.status, "La API respondió sin datos")
  return result.data
}
