import type { ScreenHelp } from "../help-types"

// app/(app)/agent/page.tsx · agent/brain/* · tasks-table.tsx · audit-table.tsx · pending-approvals-list.tsx
export const agentHelp: ScreenHelp = {
  title: "Centro del agente",
  summary: "Lo que el agente sabe de ti, lo que se está ejecutando, lo que ha pasado y lo que espera tu decisión.",
  sections: [
    {
      title: "Cerebro",
      description: "La memoria persistente de Chismoso: no depende de las conversaciones.",
      actions: [
        { label: "Resumen", detail: "Nodos, relaciones, confirmados y pendientes de validar; desglose por estado, capa y tipo; evolución de 30 días." },
        { label: "Explorador", detail: "Busca y filtra por tipo, estado o capa; abre un nodo para ver su ficha." },
        { label: "Ficha", detail: "Valor, vigencia, relaciones, historial y «¿Por qué lo sé?» con la procedencia del dato." },
        { label: "Grafo", detail: "El vecindario del nodo a 1 o 2 saltos; pulsa un nodo para navegar." },
        { label: "Confirmar, Corregir, Rechazar, Marcar obsoleto", detail: "Lo que propone el agente no se usa como hecho hasta que lo confirmas. Todo queda auditado." },
        { label: "Reconstruir cerebro / Exportar graph.json", detail: "Vuelve a proyectar lo que Chismoso sabe, o descarga el grafo completo." },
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
