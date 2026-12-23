// Lectura de propuestas para el navegador, con la sesión de la persona: qué ve cada una lo
// decide la API. Confirmar y rechazar van por server actions (server-actions/assistant.ts).
import { withSession } from "@/lib/session/with-session"
import type { Session } from "@/lib/session/token"
import { passthrough, unreachable } from "./agent-plan-proxy"
import { apiBaseUrl, clientKeyHeader } from "./base"

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function read(path: string, session: Session): Promise<Response> {
  try {
    return await passthrough(
      await fetch(`${apiBaseUrl()}/assistant/proposals${path}`, { headers: { ...clientKeyHeader(), Cookie: session.cookie }, cache: "no-store" }),
    )
  } catch {
    return unreachable()
  }
}

export const pendingProposalsProxy = withSession((_req, _ctx, session) => read("?status=PENDING", session))

export const proposalProxy = withSession<{ params: Promise<{ id: string }> }>(async (_req, ctx, session) => {
  const { id } = await ctx.params
  return UUID.test(id) ? read(`/${id}`, session) : Response.json({ message: "Identificador de propuesta no válido" }, { status: 400 })
})
