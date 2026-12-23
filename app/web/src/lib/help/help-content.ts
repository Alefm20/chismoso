import type { ScreenHelp } from "./help-types"

// Diccionario de ayuda por ruta (REQ-083). Cada entrada describe lo que hace
// la pantalla real (fuentes indicadas en cada una); al cambiar una pantalla,
// actualiza su entrada. help-content.test.ts exige una entrada por página.
export const HELP_CONTENT: Record<string, ScreenHelp> = {
  // app/(app)/page.tsx · components/app/summary/*
  "/": {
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
  },

  // app/(app)/assistant/page.tsx · components/assistant/shells/full-page.tsx
  "/assistant": {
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
  },

  // app/(app)/agent/page.tsx · agent/brain/* · tasks-table.tsx · audit-table.tsx · pending-approvals-list.tsx
  "/agent": {
    title: "Centro del agente",
    summary: "Lo que el agente sabe de ti, lo que se está ejecutando, lo que ha pasado y lo que espera tu decisión.",
    sections: [
      {
        title: "Cerebro",
        description: "La memoria persistente de FindWork: no depende de las conversaciones.",
        actions: [
          { label: "Resumen", detail: "Nodos, relaciones, confirmados y pendientes de validar; desglose por estado, capa y tipo; evolución de 30 días." },
          { label: "Explorador", detail: "Busca y filtra por tipo, estado o capa; abre un nodo para ver su ficha." },
          { label: "Ficha", detail: "Valor, vigencia, relaciones, historial y «¿Por qué lo sé?» con la procedencia del dato." },
          { label: "Grafo", detail: "El vecindario del nodo a 1 o 2 saltos; pulsa un nodo para navegar." },
          { label: "Confirmar, Corregir, Rechazar, Marcar obsoleto", detail: "Lo que propone el agente no se usa como hecho hasta que lo confirmas. Todo queda auditado." },
          { label: "Reconstruir cerebro / Exportar graph.json", detail: "Vuelve a proyectar lo que FindWork sabe, o descarga el grafo completo." },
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
  },

  // app/(app)/settings/page.tsx · components/app/settings/*
  "/settings": {
    title: "Configuración",
    summary: "Qué puede hacer el agente solo: políticas de autonomía, presupuestos diarios y parada de emergencia.",
    sections: [
      {
        title: "Autonomía",
        actions: [
          { label: "Nivel por acción", detail: "Autónomo: lo hace solo. Preparar para aprobar: lo deja como sugerencia. Enviar siempre requiere tu aprobación." },
        ],
      },
      {
        title: "Presupuestos",
        actions: [{ label: "Límites diarios", detail: "Ejecuciones de Claude, tokens y búsquedas al día. Al agotarse, te avisa y sigue sin IA." }],
      },
      {
        title: "Parada de emergencia",
        actions: [{ label: "Activar", detail: "Detiene todo el trabajo en segundo plano y bloquea las confirmaciones con efectos hasta que la desactives. No borra nada." }],
      },
    ],
    related: [{ label: "Centro del agente", href: "/agent" }],
  },
  // app/(app)/notifications/page.tsx · header/notifications-bell.tsx · notifications/*
  "/notifications": {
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
  },
}

/** Ayuda general: rutas sin entrada propia. */
export const GENERAL_HELP: ScreenHelp = {
  title: "FindWork",
  summary:
    "Un asistente con memoria que trabaja con planes, te propone qué hacer y no ejecuta nada importante sin tu aprobación.",
  sections: [
    {
      title: "Dónde está cada cosa",
      actions: [
        { label: "Resumen", detail: "Lo que necesita tu atención y la actividad reciente." },
        { label: "Asistente", detail: "El chat a pantalla completa y tus conversaciones." },
        { label: "Centro del agente", detail: "Lo que el agente sabe, sus tareas y la auditoría." },
        { label: "Configuración", detail: "Autonomía del agente, presupuestos y parada de emergencia." },
        { label: "Notificaciones", detail: "Avisos del agente y lo que espera tu decisión." },
      ],
    },
  ],
  tips: ["Pulsa Ctrl/⌘ + J para abrir el asistente desde cualquier pantalla."],
}
