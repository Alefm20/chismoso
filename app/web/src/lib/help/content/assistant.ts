import type { ScreenHelp } from "../help-types"

// app/(app)/assistant/page.tsx · components/assistant/shells/full-page.tsx
export const assistantHelp: ScreenHelp = {
  title: "Asistente",
  summary: "El chat a pantalla completa, con tu historial de conversaciones. Pregúntale por precios, ofertas, competencias o productos, o pídele que prepare un cambio.",
  sections: [
    {
      title: "Conversar",
      actions: [
        { label: "Escribir y adjuntar", detail: "Intro envía y Mayús + Intro pasa a otra línea. Puedes adjuntar hasta 4 archivos por mensaje, de 5 MB cada uno: JPG, PNG, PDF, TXT o MD." },
        { label: "Skills con «/»", detail: "Una skill es una guía para una tarea concreta, como comparar un producto o hacer un estudio. Escribe / para ver las que hay." },
        { label: "Modelo", detail: "Cada uno dice para qué va mejor. Se puede cambiar cuando no está respondiendo." },
      ],
    },
    {
      title: "Lo que propone",
      actions: [
        { label: "Confirmar o rechazar", detail: "El asistente no cambia nada: lo propone en una tarjeta. Si puedes aprobar, la confirmas ahí mismo. Caduca a las 24 horas." },
        { label: "Editar, archivar y recuperar", detail: "Pídeselo por su nombre: una competencia, un producto, una oferta, un canal o un dato de la memoria. La tarjeta dice qué se verá afectado. Nada se borra: lo archivado se puede recuperar." },
        { label: "Si no puedes aprobar", detail: "La tarjeta dice que espera a quien aprueba y, después, en qué quedó y quién lo decidió. Mientras espera, puedes retirarla." },
      ],
    },
    {
      title: "Conversaciones",
      actions: [
        { label: "Historial", detail: "Busca por título, abre una conversación anterior o elimínala. Eliminarla no se puede deshacer." },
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
