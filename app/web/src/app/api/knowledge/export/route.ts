// Descarga de GET /knowledge/export: la API exige X-Client-Key (DEC-010), que nunca
// llega al navegador, y la sesión de quien descarga.
import { apiBaseUrl, clientKeyHeader } from "@/lib/api/base"
import { withSession } from "@/lib/session/with-session"

export const GET = withSession(async (_req, _ctx, session) => {
  let res: Response
  try {
    res = await fetch(`${apiBaseUrl()}/knowledge/export`, {
      headers: { ...clientKeyHeader(), Cookie: session.cookie },
      cache: "no-store",
    })
  } catch {
    return new Response("La API de Chismoso no responde", { status: 502 })
  }
  if (!res.ok) return new Response("No se pudo descargar la memoria", { status: res.status })

  return new Response(res.body, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="memoria-de-la-empresa.json"',
    },
  })
})
