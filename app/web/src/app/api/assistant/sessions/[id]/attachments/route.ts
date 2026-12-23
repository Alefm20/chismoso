import { apiBaseUrl, clientKeyHeader } from "@/lib/api/base"
import { withSession } from "@/lib/session/with-session"

// Proxy de subida de adjuntos (DEC-010): la clave nunca llega al navegador.
// Solo el propio dashboard: un formulario de otra web (CSRF) puede enviar
// multipart sin preflight, pero su Origin no coincide con el Host.
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin")
  const host = req.headers.get("host")
  if (!origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

export const POST = withSession<{ params: Promise<{ id: string }> }>(async (req, ctx, session) => {
  if (!sameOrigin(req)) return Response.json({ message: "Petición no permitida" }, { status: 403 })
  const { id } = await ctx.params
  const file = (await req.formData().catch(() => null))?.get("file")
  if (!(file instanceof File)) return Response.json({ message: "Falta el archivo" }, { status: 400 })
  const body = new FormData()
  body.set("file", file)
  try {
    const res = await fetch(
      `${apiBaseUrl()}/assistant/sessions/${encodeURIComponent(id)}/attachments`,
      { method: "POST", headers: { ...clientKeyHeader(), Cookie: session.cookie }, body },
    )
    return new Response(await res.text(), { status: res.status, headers: { "Content-Type": "application/json" } })
  } catch {
    return Response.json({ message: "La API de Chismoso no responde" }, { status: 502 })
  }
})
