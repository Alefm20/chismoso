"use client"
import { useEffect } from "react"

/** Vuelve a cargar cada `ms` mientras `active`, p. ej. con una lectura en marcha. Con la pestaña oculta no pide nada. */
export function useReloadWhile(active: boolean, reload: () => Promise<unknown>, ms = 5000) {
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      if (!document.hidden) void reload()
    }, ms)
    return () => window.clearInterval(timer)
  }, [active, reload, ms])
}
