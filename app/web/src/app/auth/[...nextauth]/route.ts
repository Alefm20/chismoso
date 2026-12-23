// Rutas propias de Auth.js. La web entra y sale por lib/actions/auth.ts; estas quedan
// para quien las llame directamente, con las mismas reglas.
import type { NextRequest } from "next/server"
import { handlers } from "@/lib/session/auth"
import { revokeSession } from "@/lib/session/revoke"
import { sessionCookieName } from "@/lib/session/token"

/** La acción que verá Auth.js en la ruta: como él, sin contar las barras de más. */
const actionOf = (req: NextRequest) => req.nextUrl.pathname.split("/").filter(Boolean)[1]

// /auth/session firma otra vez la cookie con siete días más: quien tuviera una podría
// alargarla sin límite. Aquí nadie la usa; la sesión se lee con readSession o getMe.
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } })

const clearsSession = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith(`${sessionCookieName()}=;`))

export async function GET(req: NextRequest) {
  return actionOf(req) === "session" ? notFound() : handlers.GET(req)
}

export async function POST(req: NextRequest) {
  if (actionOf(req) === "session") return notFound()
  const res = await handlers.POST(req)
  // Salir es también cerrar la sesión en la API. Solo si Auth.js ha dado por bueno el token
  // CSRF, y eso se ve en que borra la cookie: si no, otro sitio podría echar a la persona.
  if (actionOf(req) === "signout" && clearsSession(res)) await revokeSession(req.headers.get("cookie"))
  return res
}
