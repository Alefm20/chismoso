import type { ScreenHelp } from "../help-types"

// app/(app)/agent/page.tsx · agent/brain/* · tasks-table.tsx · audit-table.tsx · pending-approvals-list.tsx
export const agentHelp: ScreenHelp = {
  title: "Centro del agente",
  summary: "La memoria de la empresa, lo que se está ejecutando, lo que ha pasado y lo que espera tu decisión.",
  sections: [
    {
      title: "Memoria",
      description: "Lo que Chismoso recuerda de la empresa y del mercado. No depende de las conversaciones.",
      actions: [
        { label: "Totales", detail: "Cuentan solo lo que tú puedes ver: otra persona puede ver otros números." },
        { label: "Buscar en la memoria", detail: "Por texto, tipo, estado o apartado. Si hay mercados o competencias guardados, también por lo que se relaciona con ellos." },
        { label: "Ficha", detail: "Qué se sabe, con qué se relaciona, su historial y de dónde salió. Si tiene pantalla propia y puedes abrirla, lleva a ella." },
        { label: "Relaciones", detail: "Un esquema y una lista con lo mismo. Elige cualquier dato para ir a él; todo funciona con el teclado." },
        { label: "Confirmar, Corregir, Rechazar, Marcar como obsoleto", detail: "Solo con permiso para cambiar la memoria. Lo que propone el asistente no se da por cierto hasta que alguien lo confirma, y todo queda registrado." },
        { label: "Poner al día y Descargar una copia", detail: "Incorpora lo último que ha pasado, o descarga lo que ves en un archivo." },
      ],
    },
    {
      title: "Tareas",
      actions: [
        { label: "Tareas en segundo plano", detail: "Lo que el sistema hace en segundo plano: tipo, ejecutor, estado, intentos, progreso y fecha." },
        { label: "Filtro de estado", detail: "En cola, en ejecución, completada, fallida, pausada o cancelada. Pasa el ratón sobre una fallida para ver el error." },
      ],
    },
    {
      title: "Auditoría",
      actions: [{ label: "Últimos 200 eventos", detail: "Qué acción, quién (persona, agente o sistema), sobre qué entidad y cuándo." }],
    },
    {
      title: "Objetivos",
      description: "Lo que el agente persigue solo, en segundo plano (una ejecución cada 4 horas por objetivo).",
      actions: [
        { label: "Nuevo objetivo", detail: "Título, meta opcional y descripción." },
        { label: "Pausar, Reanudar, Detener", detail: "Detener es definitivo." },
      ],
    },
    {
      title: "Ejecuciones",
      actions: [
        { label: "Detalle", detail: "Cada paso (presupuesto, búsquedas, novedades, IA, avance) con su estado y errores." },
        { label: "Aceptar o Descartar sugerencias", detail: "«Aceptar y ejecutar» confirma la propuesta del agente y hace esa acción; «Aceptar» solo registra tu decisión." },
        { label: "Estados de una sugerencia", detail: "Pendiente, Aceptada, Descartada, Caducada (24 h sin confirmar) o Falló (la acción no pudo hacerse). El estado lo fija la propuesta, no la pantalla." },
      ],
    },
    {
      title: "Aprobaciones pendientes",
      actions: [
        { label: "Acciones propuestas", detail: "Lo que el agente (o el chat) propone y solo tú confirmas: caducan a las 24 h y se confirman una vez. Con la parada de emergencia activa, las que tienen efectos no se pueden confirmar." },
      ],
    },
  ],
  tips: ["Recarga la página para ver tareas y eventos nuevos."],
  related: [
    { label: "Notificaciones", href: "/notifications" },
    { label: "Configuración", href: "/settings" },
  ],
}
