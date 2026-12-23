const BASE = "http://interno.invalid"
// Volver a estas tras entrar sería un bucle, o no son pantallas.
const NOT_A_DESTINATION = /^\/(?:login|recuperar|invitacion|auth|api)(?:\/|$)/

/** Cabecera con la dirección pedida: la pone proxy.ts en cada petición (una página o acción no la conoce). */
export const PATH_HEADER = "x-chismoso-path"

/** Destino tras entrar: solo una ruta de esta web; cualquier otra cosa lleva al inicio. */
export function safeInternalPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/")) return "/"
  try {
    // El mismo análisis que hace el navegador: resuelve «/\sitio», tabuladores y «..».
    const url = new URL(raw, BASE)
    const path = `${url.pathname}${url.search}${url.hash}`
    if (url.origin !== BASE || path.startsWith("//") || NOT_A_DESTINATION.test(url.pathname)) return "/"
    return path
  } catch {
    return "/"
  }
}
