import type { ScreenHelp } from "../help-types"

// app/(app)/page.tsx · components/app/summary/*
export const summaryHelp: ScreenHelp = {
  title: "Resumen",
  summary: "Qué espera tu decisión, qué ha cambiado y cómo va la lectura de las webs. Solo sale lo que tu rol te deja ver.",
  sections: [
    {
      title: "Lo pendiente",
      description: "Solo aparece lo que tiene algo pendiente. Pulsa para ir a donde se resuelve.",
      actions: [
        { label: "Espera tu decisión", detail: "Lo que puedes resolver tú: acciones y planes del asistente, webs por aprobar, tasas antiguas y ofertas por emparejar." },
        { label: "Conviene que lo sepas", detail: "Webs que no se pueden leer, tareas fallidas, avisos sin leer y lo que espera a otra persona que aprueba." },
      ],
    },
    {
      title: "Lo que cambió",
      actions: [
        { label: "Precios que cambiaron en la competencia", detail: "Los últimos 7 días, hasta 10. Primero, los que compiten con productos tuyos. Pulsa uno para ver su historial." },
        { label: "Sin porcentaje", detail: "El precio cambió de moneda y falta la tasa para comparar." },
        { label: "Actividad reciente", detail: "Lo que hicieron tú, el asistente o el sistema con planes, agentes y propuestas, y cuándo." },
      ],
    },
    {
      title: "Recogida de precios",
      actions: [{ label: "Estado de las webs", detail: "Cuántas se leen bien, cuáles fallan y por qué, y cuándo toca la próxima lectura (hora de Cuba)." }],
    },
  ],
  tips: ["Si un bloque falla, los demás se siguen viendo. Pulsa «Reintentar» en el que falló."],
  related: [
    { label: "Centro del agente", href: "/agent" },
    { label: "Notificaciones", href: "/notifications" },
  ],
}
