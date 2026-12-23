"use client"
// Encargar al asistente la receta de una web. Trabaja en segundo plano: escribe un borrador y lo
// prueba; aprobar solo puede una persona.
import { useOptionalAssistant } from "@/components/assistant/state/assistant-provider"
import { usePermissions } from "@/components/ds/permissions/permissions"

export type ReadingJob = { channelId: string; url: string; only?: string; /** Versión que hay que arreglar. */ repair?: number }

export function readingRequest({ channelId, url, only, repair }: ReadingJob): string {
  return [
    repair ? `Arregla la lectura diaria de ${url} (canal ${channelId}): la versión ${repair} no sirve.` : `Prepara la lectura diaria de ${url} (canal ${channelId}).`,
    only ? `Solo me interesa: ${only}.` : "",
    "Mira cómo es la web, guarda la receta como borrador y pruébala. Si algo falla, corrígela y vuelve a probarla.",
    "No la actives: la apruebo yo cuando vea la muestra. Si la web no permite la lectura o la bloquea, dímelo y no intentes esquivarlo.",
  ]
    .filter(Boolean)
    .join("\n")
}

export function useReadingAssistant() {
  const assistant = useOptionalAssistant()
  const { can } = usePermissions()
  return {
    /** Tiene el asistente y puede guardar borradores. */
    allowed: assistant !== null && can("ia.usar") && can("canales.gestionar"),
    running: assistant?.running ?? false,
    error: assistant?.enabled === false ? "El asistente no está disponible ahora mismo." : (assistant?.error ?? null),
    open: () => assistant?.setOpen(true),
    /** Lo deja en marcha y no espera a que acabe. `false` si el asistente ya está con otra cosa. */
    ask: (job: ReadingJob): boolean => {
      if (!assistant || assistant.running) return false
      void assistant.start("collection", readingRequest(job))
      return true
    },
  }
}
