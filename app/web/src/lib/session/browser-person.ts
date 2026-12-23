"use client"
// Lo que el navegador recuerda de una persona: la conversación abierta y lo que estaba
// escribiendo. Lleva su dueño: si entra otra (aunque la anterior no saliera: sesión
// caducada, otra pestaña) se borra antes de leer nada.
import { useEffect } from "react"
import { writeStoredSessionId } from "@/lib/api/assistant-types"

const OWNER_KEY = "chismoso.persona"
/** En sessionStorage: solo en esta pestaña, y se va al cerrarla. */
const DRAFT_KEY = "chismoso.asistente.borrador"

// El almacenamiento puede no existir o fallar (modo privado, cuota): entonces no se recuerda nada.
function safely<T>(fn: () => T, fallback: T): T {
  try {
    return fn()
  } catch {
    return fallback
  }
}

export const isBrowserOf = (userId: string) => safely(() => localStorage.getItem(OWNER_KEY) === userId, false)

/** Olvida a la persona que hubiera. Al salir. */
export function forgetPerson() {
  safely(() => {
    writeStoredSessionId(localStorage, null)
    sessionStorage.removeItem(DRAFT_KEY)
    localStorage.removeItem(OWNER_KEY)
  }, undefined)
}

/** Llamar antes de leer lo recordado. Si era de otra persona, lo borra. */
export function claimBrowser(userId: string) {
  if (isBrowserOf(userId)) return
  forgetPerson()
  safely(() => localStorage.setItem(OWNER_KEY, userId), undefined)
}

export function writeDraft(userId: string, text: string) {
  safely(() => (text ? sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ userId, text })) : sessionStorage.removeItem(DRAFT_KEY)), undefined)
}

function storedDraft(): { userId?: unknown; text?: unknown } | null {
  return safely(() => JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as { userId?: unknown; text?: unknown } | null, null)
}

export function readDraft(userId: string): string {
  const saved = storedDraft()
  if (saved?.userId === userId && typeof saved.text === "string") return saved.text
  safely(() => sessionStorage.removeItem(DRAFT_KEY), undefined)
  return ""
}

/** Ya se envió `text`. Si mientras tanto se empezó a escribir otra cosa, esa se queda. */
export function forgetDraft(text: string) {
  if (String(storedDraft()?.text ?? "").trim() === text.trim()) safely(() => sessionStorage.removeItem(DRAFT_KEY), undefined)
}

/**
 * En el marco de la app: apunta quién usa el navegador y, si otra pestaña cambia de
 * persona o sale, recarga esta. Así no se queda en pantalla nada de la anterior.
 */
export function useBrowserPerson(userId: string) {
  useEffect(() => {
    claimBrowser(userId)
    const check = () => {
      if (!isBrowserOf(userId)) window.location.reload()
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === OWNER_KEY || e.key === null) check()
    }
    // Página recuperada con «atrás» tal como estaba, sin volver a pedirla.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) check()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener("pageshow", onPageShow)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("pageshow", onPageShow)
    }
  }, [userId])
}
