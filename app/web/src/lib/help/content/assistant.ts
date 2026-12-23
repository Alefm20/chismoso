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
      title: "Conversaciones",
      actions: [
        { label: "Historial", detail: "Abre una conversación anterior o elimínala con confirmación." },
      ],
    },
  ],
  related: [{ label: "Centro del agente", href: "/agent" }],
}
