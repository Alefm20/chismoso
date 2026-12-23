import type { ScreenHelp } from "../help-types"

// app/(app)/assistant/page.tsx · components/assistant/shells/full-page.tsx
export const assistantHelp: ScreenHelp = {
  title: "Asistente",
  summary: "El chat a pantalla completa, con todas las herramientas y skills del sistema y tu historial de conversaciones.",
  sections: [
    {
      title: "Conversar",
      actions: [
        { label: "Escribir y adjuntar", detail: "Enter envía. Puedes adjuntar imágenes, PDF y texto." },
        { label: "Skills con «/»", detail: "Escribe / para ver y elegir las skills disponibles." },
        { label: "Modelo", detail: "Elige el modelo según la tarea; cambiarlo a mitad reinicia su caché." },
      ],
    },
    {
      title: "Lo que propone",
      actions: [
        { label: "Confirmar o rechazar", detail: "El asistente no cambia nada: lo propone en una tarjeta. Si puedes aprobar, la confirmas ahí mismo." },
        { label: "Si no puedes aprobar", detail: "La tarjeta dice que espera a quien aprueba y, después, en qué quedó y quién lo decidió." },
      ],
    },
    {
      title: "Conversaciones",
      actions: [
        { label: "Historial", detail: "Abre una conversación anterior o elimínala con confirmación." },
      ],
    },
  ],
  tips: [
    "Tus conversaciones son solo tuyas: ni siquiera quien aprueba tus propuestas las ve.",
    "El asistente solo puede ver y proponer lo que permite tu rol. Con el chat vacío te dice qué puede hacer en cada pantalla.",
    "Si se cierra tu sesión mientras escribes, el texto vuelve al entrar otra vez en la misma pestaña. Los archivos adjuntos, no.",
  ],
  related: [{ label: "Centro del agente", href: "/agent" }],
}
