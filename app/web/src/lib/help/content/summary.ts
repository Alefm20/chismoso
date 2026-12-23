import type { ScreenHelp } from "../help-types"

// app/(app)/page.tsx · components/app/summary/*
export const summaryHelp: ScreenHelp = {
  title: "Resumen",
  summary: "La foto rápida del sistema: qué necesita tu atención y lo último que ha pasado.",
  sections: [
    {
      title: "Necesita tu atención",
      description: "Solo aparece lo que tiene algo pendiente; cada aviso lleva a la pantalla donde resolverlo.",
      actions: [{ label: "Avisos", detail: "Por ejemplo, las tareas fallidas de esta semana." }],
    },
    {
      title: "Actividad reciente",
      actions: [{ label: "Últimos eventos", detail: "Lo que hicieron tú, el agente o el sistema, y cuándo." }],
    },
  ],
  related: [
    { label: "Centro del agente", href: "/agent" },
    { label: "Notificaciones", href: "/notifications" },
  ],
}
