import { apiBaseUrl, clientKeyHeader } from "@/lib/api/base"
import { withSession } from "@/lib/session/with-session"

// Proxy SSE server-side (DEC-010): la API solo escucha en 127.0.0.1 y exige
// X-Client-Key, que nunca llega al navegador. Si el navegador corta la
// conexión, req.signal aborta el fetch y la API mata el subproceso de Claude.
// Solo el propio dashboard: mismo origen (Origin == Host) y cuerpo JSON. Un
// formulario de otra web (CSRF) no puede poner Content-Type application/json
// sin preflight, y su Origin no coincide.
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

export const POST = withSession<{ params: Promise<{ id: string }> }>(async (req, ctx, session) => {
  if (!sameOriginJson(req)) {
    return Response.json({ message: "Petición no permitida" }, { status: 403 })
  }
  const { id } = await ctx.params
  const body = await req.text()
  let res: Response
  try {
    res = await fetch(
      `${apiBaseUrl()}/assistant/sessions/${encodeURIComponent(id)}/messages`,
      {
        method: "POST",
        headers: {
          ...clientKeyHeader(), Cookie: session.cookie,
          "Content-Type": "application/json",
        },
        body,
        signal: req.signal,
      },
    )
  } catch {
    return Response.json({ message: "La API de Chismoso no responde" }, { status: 502 })
  }

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "")
    return new Response(text || JSON.stringify({ message: res.statusText }), {
      status: res.status,
      headers: {
        "Content-Type": res.headers.get("content-type") ?? "application/json",
      },
    })
  }

  return new Response(res.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  })
})
