import { NAV, type ScreenScope } from "@/components/app/nav/nav.config"
import type { ScreenHelp } from "./help-types"
import { agentHelp } from "./content/agent"
import { assistantHelp } from "./content/assistant"
import { auditHelp } from "./content/audit"
import { collectionHelp } from "./content/collection"
import { competitorsHelp } from "./content/competitors"
import { matchingHelp } from "./content/matching"
import { notificationsHelp } from "./content/notifications"
import { offersHelp } from "./content/offers"
import { productsHelp } from "./content/products"
import { ratesHelp } from "./content/rates"
import { settingsHelp } from "./content/settings"
import { storeHelp } from "./content/store"
import { studyHelp } from "./content/study"
import { summaryHelp } from "./content/summary"
import { usersHelp } from "./content/users"

// Ayuda por ámbito (REQ-083): un archivo por pantalla en content/, con lo que
// hace la pantalla real; al cambiar una pantalla, actualiza el suyo.
export const HELP: Record<ScreenScope, ScreenHelp> = {
  all: assistantHelp,
  summary: summaryHelp,
  notifications: notificationsHelp,
  study: studyHelp,
  competitors: competitorsHelp,
  offers: offersHelp,
  matching: matchingHelp,
  products: productsHelp,
  collection: collectionHelp,
  rates: ratesHelp,
  agent: agentHelp,
  settings: settingsHelp,
  store: storeHelp,
  users: usersHelp,
  audit: auditHelp,
}

/** La misma ayuda por ruta, según el menú (lo que usa la cabecera). */
export const HELP_CONTENT: Record<string, ScreenHelp> = Object.fromEntries(NAV.map((n) => [n.href, HELP[n.scope]]))

/** Ayuda general: rutas sin entrada propia. */
export const GENERAL_HELP: ScreenHelp = {
  title: "Chismoso",
  summary:
    "Un asistente con memoria que trabaja con planes, te propone qué hacer y no ejecuta nada importante sin tu aprobación.",
  sections: [
    {
      title: "Dónde está cada cosa",
      actions: [
        { label: "Resumen", detail: "Lo que espera tu decisión, lo que cambió y cómo va la recogida." },
        { label: "Asistente", detail: "El chat a pantalla completa y tus conversaciones." },
        { label: "Centro del agente", detail: "Lo que el agente sabe, los agentes programados, sus tareas y lo que espera aprobación." },
        { label: "Configuración", detail: "Autonomía del agente, presupuestos y parada de emergencia." },
        { label: "Notificaciones", detail: "Cambios de precio, webs que no se leen y avisos del agente." },
        { label: "Mercado, Nuestra tienda y Datos", detail: "Competencias, ofertas, productos, tasas y recogida de precios. Las marcadas con «Pronto» están en preparación." },
      ],
    },
  ],
  tips: ["Pulsa Ctrl/⌘ + J para abrir el asistente desde cualquier pantalla."],
}
