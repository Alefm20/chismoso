// Primera barrera: sin sesión no se abre ninguna pantalla. No es la única: cada página
// (PageGuard), route handler (withSession) y server action (getApi) lo comprueba también.
import { NextResponse, type NextRequest } from "next/server"
import { readSession } from "@/lib/session/token"
import { unauthorized } from "@/lib/session/with-session"

const PUBLIC_PATHS = ["/login", "/recuperar", "/invitacion", "/auth"]
// /icon.png lo pide la comprobación de salud del contenedor.
const PUBLIC_FILES = ["/icon.png", "/apple-icon.png", "/favicon.ico"]

const isPublic = (pathname: string) =>
  PUBLIC_FILES.includes(pathname) || PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))

export default async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  if (isPublic(pathname) || (await readSession(request.headers.get("cookie")))) return NextResponse.next()
  if (pathname.startsWith("/api/")) return unauthorized()
  // Una redirección aquí repetiría el POST contra /login: la acción comprueba la sesión y redirige ella.
  if (request.method === "POST" && request.headers.has("next-action")) return NextResponse.next()
  // AUTH_URL: detrás de un proxy, la dirección de la petición es la interna.
  const login = new URL("/login", process.env.AUTH_URL || request.nextUrl.origin)
  if (pathname !== "/") login.searchParams.set("callbackUrl", `${pathname}${search}`)
  return NextResponse.redirect(login)
}

export const config = { matcher: ["/((?!_next/|__nextjs).*)"] }
