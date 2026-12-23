import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import createClient from "openapi-fetch"
import { PATH_HEADER, safeInternalPath } from "@/lib/session/safe-path"
import { readSession, sessionCookieName } from "@/lib/session/token"
import { ApiError, toApiError } from "./api-errors"
import { apiBaseUrl, clientKeyHeader } from "./base"
import type { paths } from "./schema"

export { ApiError }

// DEC-010: solo para Server Components y Server Actions, nunca desde el navegador. No hay
// un cliente compartido a propósito: cada petición crea el suyo con la cookie de su
// persona, y nada se guarda en caché. No usar dentro de "use cache".

/** Lleva a /login, y de vuelta a la pantalla en la que se estaba (proxy.ts la deja en PATH_HEADER). */
function toLogin(request: Headers): never {
  const back = safeInternalPath(request.get(PATH_HEADER))
  redirect(`/login?caducada=1${back === "/" ? "" : `&callbackUrl=${encodeURIComponent(back)}`}`)
}

async function withSessionHeaders() {
  const request = await headers()
  // No de las cabeceras: si una acción acaba de cambiar la sesión (contraseña nueva), Next
  // repinta la pantalla en la misma petición y ahí sigue la cookie anterior, ya cerrada.
  const name = sessionCookieName()
  const value = (await cookies()).get(name)?.value
  const session = await readSession(value && `${name}=${value}`)
  if (!session) toLogin(request)
  return { request, sent: { ...clientKeyHeader(), Cookie: session.cookie } }
}

/** Cliente tipado con la sesión de esta petición. Sin sesión, o si la API la rechaza (401), lleva a /login. */
export async function getApi() {
  const { request, sent } = await withSessionHeaders()
  const api = createClient<paths>({ baseUrl: apiBaseUrl(), headers: sent, cache: "no-store" })
  api.use({
    onResponse({ response }) {
      if (response.status === 401) toLogin(request)
    },
  })
  return api
}

/** Lo mismo para las rutas que OpenAPI no describe: devuelve el JSON o lanza ApiError. */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { request, sent } = await withSessionHeaders()
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), ...sent },
    cache: "no-store",
  })
  if (res.status === 401) toLogin(request)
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
