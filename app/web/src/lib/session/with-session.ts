import { readSession, type Session } from "./token"

/**
 * Envuelve un route handler: sin sesión responde 401 y el handler no se ejecuta. Todos
 * los de src/app/api lo llevan (lo comprueba src/app/api/protected.test.ts). El handler
 * recibe `session.cookie` para reenviarla a la API, que es quien mira los permisos.
 */
export function withSession<C = unknown>(handler: (req: Request, ctx: C, session: Session) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    const session = await readSession(req.headers.get("cookie"))
    if (!session) return unauthorized()
    const res = await handler(req, ctx, session)
    if (!res.headers.has("Cache-Control")) res.headers.set("Cache-Control", "private, no-store")
    return res
  }
}

export const unauthorized = () =>
  Response.json({ message: "Tu sesión ha caducado. Vuelve a entrar." }, { status: 401, headers: { "Cache-Control": "private, no-store" } })
