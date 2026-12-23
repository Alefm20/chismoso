// Proxy server-side de /agent-plans (DEC-010): la API solo escucha en 127.0.0.1 y
// exige X-Client-Key, que nunca llega al navegador. Mismo criterio que
// app/api/assistant/sessions/[id]/messages/route.ts: las mutaciones solo vienen
// del propio dashboard (Origin == Host y cuerpo JSON, contra CSRF).
import { connection } from "next/server"

type Ctx = { params: Promise<{ id: string }> }

function sameOriginJson(req: Request): boolean {
  const origin = req.headers.get("origin")
  const host = req.headers.get("host")
  const type = req.headers.get("content-type") ?? ""
  if (!origin || !host || !/^application\/json\b/i.test(type)) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

const PLAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const badId = () => Response.json({ message: "Identificador de plan no válido" }, { status: 400 })
const MAX_BODY = 16 * 1024

const apiUrl = (id: string, suffix = "") =>
  `${process.env.API_URL ?? "http://127.0.0.1:4000"}/agent-plans/${encodeURIComponent(id)}${suffix}`

const unreachable = () => Response.json({ message: "La API de Chismoso no responde" }, { status: 502 })

// Devuelve el cuerpo y el estado de la API tal cual (los 409/410 los muestra la tarjeta).
async function passthrough(res: Response): Promise<Response> {
  const text = await res.text().catch(() => "")
  return new Response(text || JSON.stringify({ message: res.statusText }), {
    status: res.status,
    headers: { "Content-Type": res.headers.get("content-type") ?? "application/json" },
  })
}

export async function getPlanProxy(_req: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params
  if (!PLAN_ID.test(id)) return badId()
  try {
    const res = await fetch(apiUrl(id), {
      headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
      cache: "no-store",
    })
    return await passthrough(res)
  } catch {
    return unreachable()
  }
}

export function planActionProxy(action: "approve" | "reject" | "cancel") {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    if (!sameOriginJson(req)) {
      return Response.json({ message: "Petición no permitida" }, { status: 403 })
    }
    const { id } = await ctx.params
    if (!PLAN_ID.test(id)) return badId()
    const declared = Number(req.headers.get("content-length") ?? 0)
    const body = declared > MAX_BODY ? null : await req.text()
    if (body === null || new TextEncoder().encode(body).length > MAX_BODY) {
      return Response.json({ message: "Cuerpo demasiado grande" }, { status: 413 })
    }
    try {
      const res = await fetch(apiUrl(id, `/${action}`), {
        method: "POST",
        headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "", "Content-Type": "application/json" },
        body: body || "{}",
        cache: "no-store",
      })
      return await passthrough(res)
    } catch {
      return unreachable()
    }
  }
}

// SSE: si el navegador corta, req.signal aborta el fetch hacia la API.
export async function planEventsProxy(req: Request, ctx: Ctx): Promise<Response> {
  const { id } = await ctx.params
  if (!PLAN_ID.test(id)) return badId()
  let res: Response
  try {
    res = await fetch(apiUrl(id, "/events"), {
      headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "", Accept: "text/event-stream" },
      signal: req.signal,
      cache: "no-store",
    })
  } catch {
    return unreachable()
  }
  if (!res.ok || !res.body) return passthrough(res)
  return new Response(res.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  })
}

// --- Lista, actividad y stream global (sin id de plan) ---

const rootUrl = (path: string, search = "") =>
  `${process.env.API_URL ?? "http://127.0.0.1:4000"}/agent-plans${path}${search}`

async function getJson(url: string): Promise<Response> {
  try {
    const res = await fetch(url, { headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" }, cache: "no-store" })
    return await passthrough(res)
  } catch {
    return unreachable()
  }
}

// GET /agent-plans?status=&active=&limit=&offset= (la query se reenvía tal cual).
export function listPlansProxy(req: Request): Promise<Response> {
  const incoming = new URL(req.url).searchParams
  const out = new URLSearchParams()
  for (const key of ["status", "active", "sessionId"]) {
    const v = incoming.get(key)
    if (v) out.set(key, v)
  }
  const int = (key: string) => {
    const n = Number.parseInt(incoming.get(key) ?? "", 10)
    return Number.isFinite(n) ? n : null
  }
  const limit = int("limit")
  if (limit !== null) out.set("limit", String(Math.min(100, Math.max(1, limit))))
  const offset = int("offset")
  if (offset !== null) out.set("offset", String(Math.max(0, offset)))
  const query = out.toString()
  return getJson(rootUrl("", query ? `?${query}` : ""))
}

// Con cacheComponents no hay `dynamic`: connection() fuerza que se resuelva en cada petición.
export async function planActivityProxy(): Promise<Response> {
  await connection()
  return getJson(rootUrl("/activity"))
}

// SSE global (todos los planes). La API admite 20 conexiones: un 503 llega tal cual al cliente.
export async function plansEventsProxy(req: Request): Promise<Response> {
  let res: Response
  try {
    res = await fetch(rootUrl("/events"), {
      headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "", Accept: "text/event-stream" },
      signal: req.signal,
      cache: "no-store",
    })
  } catch {
    return unreachable()
  }
  if (!res.ok || !res.body) return passthrough(res)
  return new Response(res.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  })
}
