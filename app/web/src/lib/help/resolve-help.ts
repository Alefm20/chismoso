import type { ScreenHelp } from "./help-types"

/**
 * Elige la entrada del diccionario para una ruta: la coincidencia exacta o,
 * si no, el prefijo más largo (`/profile/stack/x` → `/profile/stack`). La raíz
 * `/` solo coincide consigo misma. Sin coincidencia, la ayuda general.
 */
export function resolveHelp(
  pathname: string | null | undefined,
  dictionary: Record<string, ScreenHelp>,
  fallback: ScreenHelp,
): ScreenHelp {
  const path = normalize(pathname)
  if (dictionary[path]) return dictionary[path]
  let best: string | null = null
  for (const route of Object.keys(dictionary)) {
    if (route === "/") continue
    if (path.startsWith(`${route}/`) && (!best || route.length > best.length)) best = route
  }
  return best ? dictionary[best] : fallback
}

function normalize(pathname: string | null | undefined): string {
  const clean = (pathname ?? "/").split(/[?#]/)[0] || "/"
  return clean.length > 1 ? clean.replace(/\/+$/, "") : "/"
}
