// Rutas propias de Auth.js. La web entra y sale por lib/actions/auth.ts; estas quedan
// para quien las llame directamente, con las mismas reglas.
import type { NextRequest } from "next/server"
import { handlers } from "@/lib/session/auth"
import { revokeSession } from "@/lib/session/revoke"

export const GET = handlers.GET

export async function POST(req: NextRequest) {
  // Salir es también cerrar la sesión en la API, antes de borrar la cookie.
  if (req.nextUrl.pathname === "/auth/signout") await revokeSession(req.headers.get("cookie"))
  return handlers.POST(req)
}
