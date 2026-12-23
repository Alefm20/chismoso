import type { ScreenHelp } from "./help-types"

// Diccionario de ayuda por ruta (REQ-083). Cada entrada describe lo que hace
// la pantalla real (fuentes indicadas en cada una); al cambiar una pantalla,
// actualiza su entrada. help-content.test.ts exige una entrada por página.
export const HELP_CONTENT: Record<string, ScreenHelp> = {
  // app/(app)/page.tsx · components/app/summary/*
  "/": {
    title: "Resumen",
    summary: "La foto rápida de tu búsqueda: qué necesita tu atención, los indicadores del periodo y lo último que ha pasado.",
    sections: [
      {
        title: "Necesita tu atención",
        description: "Solo aparece lo que tiene algo pendiente; cada aviso lleva a la pantalla donde resolverlo.",
        actions: [
          { label: "Borradores y respuestas", detail: "Borradores esperando tu aprobación y respuestas sin leer, en Comunicaciones." },
          { label: "Seguimientos vencidos", detail: "Seguimientos de candidaturas cuya fecha ya pasó." },
          { label: "Errores del sistema", detail: "Fuentes de empleo con error, tareas fallidas esta semana o la cuenta de correo desconectada." },
        ],
      },
      {
        title: "Indicadores",
        description: "Cada tarjeta compara el periodo elegido (7 o 30 días) con el anterior y abre su pantalla.",
        actions: [
          { label: "Correos enviados y respuestas recibidas", detail: "Envíos reales tras tu aprobación y respuestas que llegaron a esos correos." },
          { label: "Oportunidades nuevas", detail: "Ofertas detectadas en el periodo, sin contar duplicados." },
          { label: "Candidaturas activas", detail: "Las que siguen en curso ahora; no tiene comparación porque no hay histórico de etapas." },
        ],
      },
      {
        title: "Actividad reciente",
        actions: [{ label: "Últimos eventos", detail: "Lo que hicieron tú, el agente o el sistema, con enlace a la pantalla correspondiente." }],
      },
      {
        title: "Primeros pasos",
        actions: [{ label: "Guía inicial", detail: "Mientras no haya ofertas, empresas ni candidaturas, propone subir el CV, revisar fuentes, lanzar la primera búsqueda y conectar el correo." }],
      },
    ],
    related: [
      { label: "Oportunidades", href: "/opportunities" },
      { label: "Centro del agente", href: "/agent" },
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
          { label: "CV en grande", detail: "Cuando se propone un CV, en pantallas anchas se ve a la derecha del chat." },
        ],
      },
    ],
    related: [{ label: "Perfil", href: "/profile" }],
  },

  // app/(app)/opportunities/page.tsx · opportunities-table.tsx · company-targets-table.tsx
  "/opportunities": {
    title: "Oportunidades",
    summary: "Las ofertas de empleo que han encontrado las búsquedas y las empresas objetivo, ordenadas por encaje con tu perfil.",
    sections: [
      {
        title: "Portales",
        description: "Ofertas publicadas en portales de empleo, de mayor a menor encaje.",
        actions: [
          { label: "Filtros de certeza y estado", detail: "Certeza: verificada, desactualizada o con información insuficiente. Estado: detectada, normalizada, verificada activa, desactualizada o duplicada." },
          { label: "Evaluar", detail: "Calcula el encaje de la oferta con tu perfil según los criterios de Configuración." },
          { label: "Verificar", detail: "Comprueba que la oferta sigue publicada y la marca como vigente." },
          { label: "Mostrar columnas", detail: "Elige qué columnas ver en la tabla." },
        ],
      },
      {
        title: "Company",
        description: "Las 100 empresas objetivo con mayor encaje.",
        actions: [{ label: "Ver todas en Empresas", detail: "Abre el listado completo, con filtros y paginación." }],
      },
    ],
    tips: ["Una oferta no reverificada en unos días pasa a desactualizada."],
    related: [
      { label: "Centro de búsqueda", href: "/search" },
      { label: "Configuración", href: "/settings" },
    ],
  },

  // app/(app)/companies/page.tsx · company-targets-table.tsx · company-detail-sheet.tsx · new-search-dialog.tsx
  "/companies": {
    title: "Empresas",
    summary: "Las empresas que sigues como posibles empleadores o clientes, con su encaje, contactos y señales de contratación.",
    sections: [
      {
        title: "Buscar y filtrar",
        actions: [
          { label: "Buscar por nombre, descripción o dominio", detail: "Filtra la lista mientras escribes." },
          { label: "Estado y Relación", detail: "Estado: nueva, investigada, contactada o descartada. Relación: empleador, cliente o ambos." },
          { label: "Ver en mapa", detail: "Abre el Mapa con los mismos filtros para ver dónde están las empresas." },
          { label: "Mostrar columnas", detail: "Elige qué columnas ver: sector, tamaño, tecnologías, certeza, encaje, origen, contactos…" },
        ],
      },
      {
        title: "Añadir empresas",
        actions: [
          { label: "Añadir empresa", detail: "Da de alta una empresa a mano: nombre, web, sector, ubicación, tecnologías y relación." },
          { label: "Nueva búsqueda › Asistente", detail: "Abre el asistente para que proponga empresas según lo que le pidas." },
          { label: "Nueva búsqueda › Búsqueda en mapa (OSM)", detail: "Busca negocios por categorías y zona en OpenStreetMap; los resultados se guardan en segundo plano." },
        ],
      },
      {
        title: "Detalle de una empresa",
        actions: [
          { label: "Ver detalle", detail: "Datos, canales de contacto y señales de contratación de la empresa." },
          { label: "Estado y Relación", detail: "Cámbialos desde el detalle; el cambio queda auditado." },
          { label: "Investigar web", detail: "Encola la lectura de la web pública de la empresa para sacar contacto, tecnologías y señales." },
        ],
      },
    ],
    tips: ["El asistente nunca contacta a una empresa: como mucho la propone o la guarda si se lo aceptas."],
    related: [
      { label: "Centro de búsqueda", href: "/search" },
      { label: "Comunicaciones", href: "/communications" },
    ],
  },

  // app/(app)/map/page.tsx · components/app/map/*
  "/map": {
    title: "Mapa",
    summary: "Todas las empresas encontradas sobre un mapa, con filtros, lista y detalle para decidir dónde actuar.",
    sections: [
      {
        title: "Filtrar",
        actions: [
          { label: "Buscar empresa", detail: "Filtra por nombre, descripción o dominio. Atajo: / o Ctrl/⌘+K." },
          { label: "Filtros", detail: "Estado, relación, certeza, origen, sector, país, ciudad, tecnologías y encaje mínimo. Cada opción muestra cuántas empresas hay." },
          { label: "Indicadores", detail: "Contactadas y Con señales aplican ese filtro con un clic." },
        ],
      },
      {
        title: "Leer el mapa",
        actions: [
          { label: "Colorear por", detail: "Cambia el color de los puntos: estado, encaje, relación o certeza. La leyenda permite ocultar categorías." },
          { label: "Rombo", detail: "Un punto con forma de rombo tiene señales de contratación." },
          { label: "Grupos", detail: "El número indica cuántas empresas agrupa y el anillo, la proporción de colores." },
          { label: "Controles", detail: "Acercar, alejar, ajustar a los resultados, tu ubicación y cambiar a satélite." },
        ],
      },
      {
        title: "Lista y detalle",
        actions: [
          { label: "Lista", detail: "Las empresas de la zona visible, de mayor a menor encaje. Las flechas recorren la lista." },
          { label: "Detalle", detail: "Estado editable, contactos, señales, datos de la empresa y acciones como investigar su web. Esc lo cierra." },
          { label: "Sin ubicación", detail: "Las empresas sin coordenadas no salen en el mapa: se ven en la tabla." },
        ],
      },
    ],
    tips: ["La URL guarda filtros, color y empresa seleccionada: puedes compartirla tal cual."],
    related: [
      { label: "Empresas", href: "/companies" },
      { label: "Centro de búsqueda", href: "/search" },
    ],
  },

  // app/(app)/applications/page.tsx · applications-table.tsx
  "/applications": {
    title: "Candidaturas",
    summary: "El seguimiento de cada candidatura: en qué etapa está, qué comunicaciones ha habido y qué seguimientos tiene programados.",
    sections: [
      {
        title: "Listado",
        actions: [
          { label: "Vacante / Empresa", detail: "A qué oferta o empresa corresponde la candidatura." },
          { label: "Etapa", detail: "Preparando, enviada, en proceso, entrevista, oferta, rechazada, sin respuesta o retirada. Puedes cambiarla tú." },
        ],
      },
      {
        title: "Ver detalle",
        actions: [
          { label: "Historial", detail: "Los eventos de comunicación reales de la candidatura." },
          { label: "Seguimientos", detail: "Los recordatorios programados y su estado." },
          { label: "Entrevistas", detail: "Las entrevistas de esa candidatura, con su hora y estado; «Nueva entrevista» la crea ya ligada a ella." },
        ],
      },
      {
        title: "Página de la candidatura (clic en la oferta)",
        actions: [
          { label: "Correo", detail: "La vista previa exacta del correo, con las 5 plantillas, el motivo del agente y el CV adjunto. «Aprobar este correo» cubre texto, plantilla y PDF; después puedes enviarlo." },
          { label: "Paquete para formulario", detail: "CV, carta y respuestas habituales con su procedencia, el botón a la oferta y «Marcar presentada» (la presentas tú)." },
          { label: "Documentos e intentos", detail: "Cada versión de CV y carta con su hash y descarga, y cada envío o presentación con su evidencia." },
        ],
      },
    ],
    tips: [
      "Al enviar un correo aprobado, la candidatura pasa sola de «preparando» a «enviada».",
      "Al crear la primera entrevista, la candidatura pasa a «entrevista» (nunca retrocede de etapa).",
    ],
    related: [
      { label: "Comunicaciones", href: "/communications" },
      { label: "Entrevistas", href: "/interviews" },
    ],
  },

  // Alias para la ruta dinámica (app/(app)/applications/[id]/page.tsx).
  get "/applications/[id]"() {
    return HELP_CONTENT["/applications"]
  },

  // app/(app)/interviews/page.tsx · interviews/[id]/page.tsx · components/app/interviews/*
  "/interviews": {
    title: "Entrevistas",
    summary: "Tu agenda de entrevistas, cada una ligada a una candidatura, con ficha de preparación y archivo de calendario. FindWork nunca acepta, rechaza ni reprograma nada ante la empresa: responder se hace con borradores que apruebas tú.",
    sections: [
      {
        title: "El calendario",
        description: "Siempre visible, aunque no tengas entrevistas. Todo se calcula en tu zona horaria (la de Configuración).",
        actions: [
          { label: "Semana · Mes · Año", detail: "Pestañas a la derecha de la barra (Mes por defecto). ‹ › cambian de periodo y «Hoy» vuelve a hoy. En Mes, «+N más» abre ese día en Semana; en Año, pulsar un mes o un día abre Mes." },
          { label: "Seleccionar una entrevista", detail: "Abre su detalle a la derecha (abajo en móvil): hora en tu zona y en la de la entrevista, enlace, dirección, acciones y «Ver detalle completo»." },
          { label: "Sin selección", detail: "Las 5 próximas entrevistas y, si las hay, las detectadas en tu correo: «Revisar» las abre. Posibles entrevistas extraídas de correos entrantes (contenido externo, solo texto): Confirmar abre el formulario prerrellenado; si eliges una candidatura de otra empresa se te avisa y puedes «Confirmar igualmente». Descartar pide confirmación." },
          { label: "Crear desde un hueco", detail: "Pulsar un día (Mes) o una franja (Semana) vacíos abre «Nueva entrevista» con la fecha y la hora prerrellenadas." },
        ],
      },
      {
        title: "Teclado",
        actions: [
          { label: "Flechas", detail: "Mueven el foco por días (Mes), franjas (Semana) o meses (Año); RePág/AvPág cambian de periodo." },
          { label: "Intro", detail: "Abre la entrevista enfocada o, en un hueco, crea una nueva." },
          { label: "Esc", detail: "Cierra el detalle y devuelve el foco al calendario." },
          { label: "T", detail: "Vuelve a hoy. Con el detalle abierto, ↑/↓ pasan a la entrevista anterior/siguiente del periodo." },
        ],
      },
      {
        title: "Crear y editar",
        description: "La hora se guarda con la zona horaria de la entrevista y se muestra en la tuya (la de Configuración) y, si es distinta, también en la de la entrevista.",
        actions: [
          { label: "Nueva entrevista", detail: "Candidatura obligatoria, tipo, fecha y hora con zona IANA, duración, enlace o dirección, entrevistador, ronda y notas. Sin enlace (videollamada) o dirección (presencial) se puede guardar, pero se avisa." },
          { label: "Marcar hecha / Cancelar", detail: "Piden confirmación. Una entrevista hecha solo permite editar sus notas; cancelarla no avisa a la empresa." },
        ],
      },
      {
        title: "Detalle de una entrevista",
        actions: [
          { label: "Ficha de preparación", detail: "Empresa, investigación, oferta, candidatura, CV y correos, todo de datos ya guardados y con su procedencia. Nada se inventa." },
          { label: "Mis notas de preparación", detail: "Un campo propio que puedes editar." },
          { label: "Añadir al calendario", detail: "Descarga un archivo .ics. Tu calendario no se actualiza solo: si cambias la entrevista, avisa «cambió desde tu última descarga» y debes volver a descargarlo." },
          { label: "Preparar agradecimiento", detail: "Solo en entrevistas hechas: crea un borrador normal (nunca se envía solo). Si no hay un canal conocido, eliges uno de los de la empresa." },
        ],
      },
    ],
    tips: ["Los recordatorios llegan como notificación 24 h y 1 h antes de cada entrevista programada."],
    related: [
      { label: "Candidaturas", href: "/applications" },
      { label: "Comunicaciones", href: "/communications" },
      { label: "Notificaciones", href: "/notifications" },
    ],
  },
  // Alias para la ruta dinámica (la resolución por prefijo ya cubre /interviews/<id>).
  get "/interviews/[id]"() {
    return HELP_CONTENT["/interviews"]
  },

  // app/(app)/communications/page.tsx · gmail-banner.tsx · contact-list.tsx · message-view.tsx · drafts-table.tsx · send-queue-panel.tsx
  "/communications": {
    title: "Comunicaciones",
    summary: "Tu bandeja de Gmail organizada por contacto y los borradores que el agente prepara para que los revises. Nada sale sin tu aprobación.",
    sections: [
      {
        title: "Gmail",
        actions: [
          { label: "Conectar / Reconectar Gmail", detail: "Autoriza a FindWork a leer y enviar desde tu cuenta. Si la conexión caduca, aparece «Reconectar»." },
          { label: "Sincronizar", detail: "Trae ya los correos nuevos; además se sincroniza solo cada 5 minutos." },
        ],
      },
      {
        title: "Bandeja",
        actions: [
          { label: "Buscar por empresa, email o persona", detail: "Filtra los contactos." },
          { label: "Contactos y mensajes", detail: "Elige un contacto para ver sus mensajes; abre uno para leerlo y ver sus adjuntos." },
          { label: "Marcar como no leído", detail: "Devuelve el mensaje a no leído." },
        ],
      },
      {
        title: "Borradores pendientes",
        description: "Correos que preparó el agente. Revísalos aquí antes de que salgan.",
        actions: [
          { label: "Aprobar", detail: "Autoriza ese borrador exacto para un único envío, con caducidad." },
          { label: "Enviar", detail: "Envía el borrador aprobado por Gmail. Si supera un límite (por día o por dominio) no falla: queda «En cola · sale el …»." },
          { label: "Rechazar", detail: "Anula la aprobación vigente; el borrador no se enviará." },
          { label: "Ver detalle", detail: "Contenido (para, asunto, cuerpo) e historial; editar crea una nueva versión que vuelve a necesitar aprobación." },
        ],
      },
      {
        title: "Cola de envíos",
        description: "Aparece cuando hay algo en ella. Lo que supera un límite espera aquí y sale en el horario laboral del destinatario; antes de salir se revalida todo.",
        actions: [
          { label: "En cola", detail: "Correos con su hora de salida («Sale el …») y el motivo. «Cancelar envío» pide confirmación y exige aprobar de nuevo para enviarlo." },
          { label: "Enviados y Cancelados", detail: "Lo que ya salió desde la cola y lo que se canceló, con su motivo (lista de no contactar, aprobación caducada, 72 h en cola…)." },
          { label: "Resultado desconocido: Salió / No salió", detail: "Si no se sabe si Gmail envió el correo, no se reintenta solo. Mira en Enviados de Gmail y márcalo. Si dices «No salió» pero Gmail lo tiene, se registra como enviado; si Gmail no responde, prueba más tarde." },
        ],
      },
      {
        title: "Parada de emergencia",
        actions: [{ label: "Aviso rojo", detail: "Con la parada activa no sale ningún correo y la cola queda en pausa. Se desactiva en Configuración › Parada de emergencia." }],
      },
    ],
    tips: [
      "Cambiar cualquier cosa de un borrador invalida su aprobación anterior.",
      "Los límites y la línea de baja se editan en Configuración › Envíos y no contactar.",
    ],
    related: [
      { label: "Candidaturas", href: "/applications" },
      { label: "Configuración", href: "/settings" },
    ],
  },

  // app/(app)/profile/page.tsx · profile/tabs/*
  "/profile": {
    title: "Perfil",
    summary: "Lo que FindWork sabe de ti para buscar y escribir por ti: tu CV, los hechos sacados de él y tus preferencias de empleo.",
    sections: [
      {
        title: "CV",
        actions: [
          { label: "Importar nuevo CV", detail: "Sube un CV; se guarda como nueva versión sin borrar las anteriores." },
          { label: "Versiones", detail: "Selecciona una versión para previsualizarla o descargarla, o elimínala." },
        ],
      },
      {
        title: "Hechos",
        actions: [
          { label: "Nuevo hecho", detail: "Añade experiencia, habilidad, tecnología, proyecto, logro, formación, idioma o enlace. Necesita un CV subido." },
          { label: "Eliminar hecho", detail: "Lo quita de tu perfil (queda en la auditoría)." },
        ],
      },
      {
        title: "Preferencias",
        actions: [
          { label: "Qué buscas", detail: "Posiciones, seniority, modalidad (remoto, híbrido, presencial), tipo de contrato y salario." },
          { label: "Ubicación y contacto", detail: "Ubicaciones separadas por coma, teléfono y correo." },
          { label: "Guardar preferencias", detail: "Guarda los cambios; el agente los usa en sus búsquedas." },
        ],
      },
    ],
    tips: ["Los mensajes solo usan hechos confirmados: revisa los hechos tras subir un CV."],
    related: [
      { label: "Stack tecnológico", href: "/profile/stack" },
      { label: "Cerebro", href: "/agent" },
    ],
  },

  // app/(app)/profile/stack/page.tsx · technology-stack-form.tsx · import-cv-button.tsx
  "/profile/stack": {
    title: "Stack tecnológico",
    summary: "Las tecnologías que dominas, por categoría. Es la base para evaluar el encaje de ofertas y empresas.",
    sections: [
      {
        title: "Editar el stack",
        actions: [
          { label: "Categorías", detail: "Frontend, backend, bases de datos, DevOps, cloud, móvil, testing y otras: marca las tecnologías que dominas en cada una." },
          { label: "Añadir tecnología", detail: "Si falta alguna, añádela a su categoría (p. ej. SvelteKit)." },
          { label: "Guardar stack", detail: "Guarda la selección en tu perfil." },
        ],
      },
    ],
    related: [{ label: "Perfil", href: "/profile" }],
  },

  // app/(app)/search/page.tsx · sources-table.tsx · recent-searches.tsx · search-form.tsx
  "/search": {
    title: "Centro de búsqueda",
    summary: "Desde dónde busca FindWork (las fuentes) y qué busca (tus búsquedas), y cuándo se lanzan: a mano, por el agente o programadas.",
    sections: [
      {
        title: "Fuentes",
        actions: [
          { label: "Estado y acceso", detail: "Si la fuente responde, por qué vía se consulta (API, feed, mapa…) y su último error." },
          { label: "Activadores admitidos", detail: "Quién puede lanzarla: Manual, Agente o Programado." },
          { label: "Probar", detail: "Comprueba ahora que la fuente responde y actualiza su estado." },
        ],
      },
      {
        title: "Búsquedas",
        actions: [
          { label: "Nueva búsqueda", detail: "¿Qué buscas? (trabajo, empleadores o clientes), términos, zonas, tecnologías, fuentes, activadores y frecuencia." },
          { label: "Guardar / Guardar y lanzar ahora", detail: "Guarda la búsqueda, o la guarda y la lanza en el momento." },
          { label: "Lanzar", detail: "Abre una ejecución por fuente; el worker las procesa en segundo plano." },
          { label: "Editar", detail: "Cambia criterios, activadores y programación." },
          { label: "Ejecuciones", detail: "Una por fuente consultada, la más reciente primero, con su resultado." },
          { label: "Eliminar", detail: "Borra la búsqueda tras confirmarlo." },
        ],
      },
    ],
    tips: ["Al lanzar una búsqueda verás su progreso y su resultado en la bandeja de actividad, en la esquina inferior de la pantalla."],
    related: [
      { label: "Oportunidades", href: "/opportunities" },
      { label: "Centro del agente", href: "/agent" },
    ],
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
          { label: "Tareas en segundo plano", detail: "Ejecuciones de búsqueda e investigaciones de empresa: tipo, ejecutor, estado, intentos, progreso y fecha." },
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
          { label: "Nuevo objetivo", detail: "Empleo, empleador o cliente; título, meta opcional y búsquedas vinculadas." },
          { label: "Pausar, Reanudar, Detener", detail: "Detener es definitivo. El agente nunca contacta a nadie sin tu aprobación." },
        ],
      },
      {
        title: "Ejecuciones",
        actions: [
          { label: "Detalle", detail: "Cada paso (presupuesto, búsquedas, novedades, IA, avance) con su estado y errores." },
          { label: "Aceptar o Descartar sugerencias", detail: "El botón dice qué ejecuta («Aceptar y crear objetivo», «…enriquecer la empresa», «…lanzar la búsqueda»). Aceptar confirma la propuesta del agente y ejecuta esa acción interna; nunca envía correos." },
          { label: "Estados de una sugerencia", detail: "Pendiente, Aceptada, Descartada, Caducada (24 h sin confirmar) o Falló (la acción no pudo hacerse). El estado lo fija la propuesta, no la pantalla." },
        ],
      },
      {
        title: "Aprobaciones pendientes",
        actions: [
          { label: "Acciones propuestas", detail: "Lo que el agente (o el chat) propone y solo tú confirmas: caducan a las 24 h y se confirman una vez. Con la parada de emergencia activa, las que tienen efectos no se pueden confirmar. Las de CV se revisan antes en el asistente." },
          { label: "Borradores y rechazados", detail: "Correos del agente que esperan tu revisión." },
          { label: "Revisar en Comunicaciones", detail: "Abre la pantalla donde se aprueban y envían." },
        ],
      },
    ],
    tips: ["Recarga la página para ver tareas y eventos nuevos."],
    related: [
      { label: "Comunicaciones", href: "/communications" },
      { label: "Centro de búsqueda", href: "/search" },
      { label: "Notificaciones", href: "/notifications" },
      { label: "Configuración", href: "/settings" },
    ],
  },

  // app/(app)/settings/page.tsx · active-config-section.tsx · version-history-table.tsx
  "/settings": {
    title: "Configuración",
    summary: "Cómo puntúa FindWork el encaje y qué puede hacer el agente solo: políticas de autonomía, presupuestos diarios, límites de envío, lista de no contactar y parada de emergencia.",
    sections: [
      {
        title: "Autonomía",
        actions: [
          { label: "Nivel por acción", detail: "Autónomo: lo hace solo. Preparar para aprobar: lo deja como sugerencia. Enviar siempre requiere tu aprobación." },
        ],
      },
      {
        title: "Presupuestos",
        actions: [{ label: "Límites diarios", detail: "Ejecuciones de Claude, tokens, borradores y búsquedas al día. Al agotarse, te avisa y sigue sin IA." }],
      },
      {
        title: "Envíos y no contactar",
        description: "Seguridad de los correos: nada sale a quien esté en la lista ni por encima de los límites.",
        actions: [
          { label: "Primeros contactos por día y días entre contactos al mismo dominio", detail: "Por defecto 20 al día y 1 por dominio cada 3 días. Lo que los supera queda en la cola de envíos, no se pierde. Responder en un hilo y los seguimientos programados no cuentan." },
          { label: "Tu zona horaria y zona del destinatario por defecto", detail: "La tuya marca cuándo empieza el día para el límite; la del destinatario fija su horario laboral cuando no se conoce la suya (nombres IANA, p. ej. Europe/Madrid)." },
          { label: "Línea de baja", detail: "Texto que se añade al final de cada primer correo. Quien responda BAJA entra solo en la lista y recibes un aviso." },
          { label: "Lista de no contactar", detail: "Emails o dominios (un dominio incluye sus subdominios), con valor completo, motivo y fecha. «Añadir» a mano; «Quitar» pide confirmación y revierte una baja." },
        ],
      },
      {
        title: "Parada de emergencia",
        actions: [{ label: "Activar", detail: "Detiene todo el trabajo en segundo plano (búsquedas, enriquecimiento, herramientas del agente, la cola de envíos) y bloquea los envíos y las confirmaciones con efectos hasta que la desactives. No borra nada." }],
      },
      {
        title: "Activa",
        actions: [
          { label: "Criterios", detail: "Cada criterio tiene clave, etiqueta y peso." },
          { label: "Criterios excluyentes", detail: "Si no se cumplen, descartan la oportunidad sea cual sea su puntuación." },
          { label: "Umbral", detail: "Puntuación mínima para considerar que algo encaja." },
          { label: "Explicación de la IA", detail: "Activa una explicación en lenguaje natural de cada evaluación." },
          { label: "Guardar como nueva versión", detail: "Crea una versión nueva y la deja activa." },
        ],
      },
      {
        title: "Historial",
        actions: [{ label: "Activar", detail: "Vuelve a una versión anterior; las evaluaciones nuevas usarán esa." }],
      },
    ],
    related: [{ label: "Oportunidades", href: "/opportunities" }],
  },
  // app/(app)/notifications/page.tsx · header/notifications-bell.tsx · notifications/*
  "/notifications": {
    title: "Notificaciones",
    summary: "Avisos del agente y de los envíos: lo que espera tu decisión, ejecuciones fallidas, presupuesto agotado, objetivos cumplidos y correos en cola, enviados o con resultado desconocido.",
    sections: [
      {
        title: "Bandeja",
        actions: [
          { label: "Todas / No leídas", detail: "Filtra la lista." },
          { label: "Entrevistas", detail: "Los recordatorios de entrevista (24 h y 1 h antes) llevan un icono de calendario y abren su detalle; una entrevista detectada en el correo lleva a Entrevistas › Detectadas." },
          { label: "Pulsar un aviso", detail: "Lo marca como leído y te lleva a donde actuar: las sugerencias del agente, a Aprobaciones pendientes; los correos en cola o con resultado desconocido, a la cola de envíos; una baja automática, a Configuración › Envíos y no contactar." },
          { label: "Icono de envío", detail: "Los avisos de la cola de envíos (en cola, enviado, cancelado, resultado desconocido, baja) llevan un icono de avión de papel con el color de su gravedad." },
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
    "FindWork busca empleo, empleadores y clientes por ti, te propone qué hacer y nunca contacta a nadie sin tu aprobación.",
  sections: [
    {
      title: "Dónde está cada cosa",
      actions: [
        { label: "Resumen", detail: "Indicadores y actividad reciente." },
        { label: "Oportunidades", detail: "Ofertas detectadas y empresas objetivo." },
        { label: "Empresas", detail: "Empresas que sigues, en tabla." },
        { label: "Candidaturas", detail: "En qué etapa está cada candidatura." },
        { label: "Comunicaciones", detail: "Bandeja de Gmail y borradores pendientes de aprobar." },
        { label: "Perfil", detail: "CV, hechos y preferencias de empleo." },
        { label: "Centro de búsqueda", detail: "Fuentes y búsquedas con sus activadores." },
        { label: "Centro del agente", detail: "Lo que el agente sabe, sus tareas y la auditoría." },
        { label: "Configuración", detail: "Encaje, autonomía del agente, presupuestos y parada de emergencia." },
        { label: "Notificaciones", detail: "Avisos del agente y lo que espera tu decisión." },
      ],
    },
  ],
  tips: ["Pulsa Ctrl/⌘ + J para abrir el asistente desde cualquier pantalla."],
}
