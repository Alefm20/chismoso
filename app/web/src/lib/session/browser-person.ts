"use client"
// Lo que el navegador recuerda de una persona: la conversación abierta y lo que estaba
// escribiendo. Lleva su dueño: si entra otra (aunque la anterior no saliera: sesión
// caducada, otra pestaña) se borra antes de leer nada.
import { useEffect, useRef } from "react"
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

/** Hay otra persona apuntada, o ninguna. Sin almacenamiento no se sabe: no se da por cambiada. */
const changedFrom = (userId: string) => safely(() => localStorage.getItem(OWNER_KEY) !== userId, false)

/** Carga completa de la página: lo único que vacía la memoria de la pestaña. */
export const reloadPage = { now: () => window.location.reload() }

/** En esta carga de la página se ha abierto la app de alguien. */
let appOpened = false

/**
 * En el marco de la app: apunta quién usa el navegador y, si otra pestaña cambia de
 * persona o sale, recarga esta. Así no se queda en pantalla nada de la anterior.
 */
export function useBrowserPerson(userId: string) {
  // Next guarda oculta la pantalla de la que se sale: al volver a ella los efectos se
  // repiten, pero las referencias siguen. Entonces no se apunta a nadie: se comprueba.
  const claimed = useRef<string | null>(null)
  useEffect(() => {
    appOpened = true
    const check = () => {
      if (changedFrom(userId)) reloadPage.now()
    }
    if (claimed.current === userId) check()
    else {
      claimed.current = userId
      claimBrowser(userId)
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

/**
 * En las pantallas de acceso. Sin sesión, una acción o un enlace traen aquí sin carga
 * completa, y la pantalla de la persona anterior sigue oculta en la pestaña, con sus
 * mensajes, aunque después entre otra. Se recarga para que no quede nada.
 */
export function useFreshPage() {
  useEffect(() => {
    if (appOpened) reloadPage.now()
  }, [])
}
