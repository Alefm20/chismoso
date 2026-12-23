import type { ScreenHelp } from "../help-types"

// app/(app)/notifications/page.tsx · header/notifications-bell.tsx · notifications/*
export const notificationsHelp: ScreenHelp = {
  title: "Notificaciones",
  summary: "Cambios de precio de la competencia, webs que dejan de leerse, lo que espera una decisión y los avisos del agente. Solo ves los de lo que tu rol te deja ver.",
  sections: [
    {
      title: "Bandeja",
      actions: [
        { label: "Todas / No leídas", detail: "Filtra la lista." },
        { label: "Pulsar un aviso", detail: "Lo marca como leído y te lleva a donde actuar: las sugerencias del agente, a Aprobaciones pendientes." },
        { label: "«3 veces, la última…»", detail: "Lo mismo volvió a pasar antes de que nadie lo leyera: se junta en un solo aviso, con lo último que pasó." },
        { label: "Cambio de precio", detail: "Una oferta emparejada con un producto tuyo cambió de precio. Lleva a la ficha del producto." },
        { label: "Tasa antigua", detail: "Una tasa que se usa tiene más de 3 días. Lleva a Tasas y se quita sola al registrar una reciente." },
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
