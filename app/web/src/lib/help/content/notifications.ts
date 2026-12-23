import type { ScreenHelp } from "../help-types"

// app/(app)/notifications/page.tsx · header/notifications-bell.tsx · notifications/*
export const notificationsHelp: ScreenHelp = {
  title: "Notificaciones",
  summary: "Avisos del agente: lo que espera tu decisión, ejecuciones fallidas, presupuesto agotado, objetivos cumplidos y parada de emergencia.",
  sections: [
    {
      title: "Bandeja",
      actions: [
        { label: "Todas / No leídas", detail: "Filtra la lista." },
        { label: "Pulsar un aviso", detail: "Lo marca como leído y te lleva a donde actuar: las sugerencias del agente, a Aprobaciones pendientes." },
        { label: "Marcar todas como leídas", detail: "Deja el contador de la campana a cero." },
      ],
    },
  ],
  tips: ["La campana de la cabecera se actualiza al navegar y cada 30 segundos."],
  related: [
    { label: "Centro del agente", href: "/agent" },
    { label: "Configuración", href: "/settings" },
  ],
}
