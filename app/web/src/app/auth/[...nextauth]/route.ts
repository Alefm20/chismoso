// Rutas propias de Auth.js. La web entra y sale por lib/actions/auth.ts; estas quedan
// para quien las llame directamente, con las mismas reglas.
import type { NextRequest } from "next/server"
import { handlers } from "@/lib/session/auth"
import { revokeSession } from "@/lib/session/revoke"

/** La acción que verá Auth.js en la ruta: como él, sin contar las barras de más. */
const actionOf = (req: NextRequest) => req.nextUrl.pathname.split("/").filter(Boolean)[1]

// /auth/session firma otra vez la cookie con siete días más: quien tuviera una podría
// alargarla sin límite. Aquí nadie la usa; la sesión se lee con readSession o getMe.
const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } })

export async function GET(req: NextRequest) {
  return actionOf(req) === "session" ? notFound() : handlers.GET(req)
}

export async function POST(req: NextRequest) {
  if (actionOf(req) === "session") return notFound()
  // Salir es también cerrar la sesión en la API, antes de borrar la cookie.
  if (req.nextUrl.pathname === "/auth/signout") await revokeSession(req.headers.get("cookie"))
  return handlers.POST(req)
}
