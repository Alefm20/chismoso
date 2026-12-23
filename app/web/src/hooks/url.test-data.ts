// La dirección de la página en los tests: `router.replace` la cambia y la pantalla se entera, como en Next.
import { useSyncExternalStore } from "react"

const listeners = new Set<() => void>()
let search = ""

export const testUrl = {
  get search() {
    return search
  },
  set search(next: string) {
    search = next
    listeners.forEach((l) => l())
  },
}
/** Para el `router` del test. */
export const replaceUrl = (href: string) => void (testUrl.search = href.split("?")[1] ?? "")
/** Para `useSearchParams`. */
export function useTestSearchParams() {
  return new URLSearchParams(useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => search, () => search))
}
