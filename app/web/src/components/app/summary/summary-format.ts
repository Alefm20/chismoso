import type { AttentionKey, Summary, SummaryActivityItem, SummaryKpi } from "@/lib/api/summary-types"

export type Trend = { label: string; direction: "up" | "down" | "flat" | "new" }

// Variación respecto al periodo anterior. Sin periodo anterior comparable no
// se inventa nada: null.
export function trendOf(kpi: SummaryKpi): Trend | null {
  if (kpi.previous === null) return null
  if (kpi.previous === 0) {
    return kpi.value === 0 ? { label: "Sin cambios", direction: "flat" } : { label: "Nuevo", direction: "new" }
  }
  const pct = Math.round(((kpi.value - kpi.previous) / kpi.previous) * 100)
  if (pct === 0) return { label: "0%", direction: "flat" }
  return { label: `${pct > 0 ? "+" : ""}${pct}%`, direction: pct > 0 ? "up" : "down" }
}

export const KPI_CONFIG = [
  { key: "emailsSent", label: "Correos enviados", href: "/communications" },
  { key: "repliesReceived", label: "Respuestas recibidas", href: "/communications" },
  { key: "newOpportunities", label: "Oportunidades nuevas", href: "/opportunities" },
  { key: "activeApplications", label: "Candidaturas activas", href: "/applications" },
] as const satisfies readonly { key: keyof Summary["kpis"]; label: string; href: string }[]

export const ATTENTION_CONFIG: Record<AttentionKey, { text: (n: number) => string; href: string; cta: string }> = {
  pending_drafts: {
    text: (n) => `${n} ${n === 1 ? "borrador espera" : "borradores esperan"} tu aprobación`,
    href: "/communications",
    cta: "Revisar",
  },
  unread_replies: {
    text: (n) => `${n} ${n === 1 ? "respuesta sin leer" : "respuestas sin leer"}`,
    href: "/communications",
    cta: "Abrir bandeja",
  },
  due_follow_ups: {
    text: (n) => `${n} ${n === 1 ? "seguimiento vencido" : "seguimientos vencidos"}`,
    href: "/applications",
    cta: "Ver candidaturas",
  },
  failing_sources: {
    text: (n) => `${n} ${n === 1 ? "fuente de empleo con error" : "fuentes de empleo con error"}`,
    href: "/search",
    cta: "Ver fuentes",
  },
  failed_tasks: {
    text: (n) => `${n} ${n === 1 ? "tarea fallida" : "tareas fallidas"} esta semana`,
    href: "/agent",
    cta: "Ver tareas",
  },
  mail_disconnected: {
    text: () => "La cuenta de correo necesita reconectarse",
    href: "/settings",
    cta: "Reconectar",
  },
}

const STAGE_LABEL: Record<string, string> = {
  PREPARING: "preparando",
  SENT: "enviada",
  IN_PROCESS: "en proceso",
  INTERVIEW: "en entrevista",
  OFFER: "con oferta",
  REJECTED: "rechazada",
  NO_RESPONSE: "sin respuesta",
  WITHDRAWN: "retirada",
}

const ACTOR_LABEL: Record<SummaryActivityItem["actorType"], string> = {
  PERSON: "Tú",
  AGENT: "El agente",
  SYSTEM: "El sistema",
}

export function actorLabel(item: Pick<SummaryActivityItem, "actorType">) {
  return ACTOR_LABEL[item.actorType]
}

// Frase en español de un evento de auditoría. Lo que no se reconoce se
// muestra tal cual, para no esconder actividad nueva.
export function describeActivity(item: SummaryActivityItem): string {
  const s = item.subject
  const withSubject = (text: string, fallback: string) => (s ? `${text}: ${s}` : fallback)
  switch (item.action) {
    case "opportunity.ingested":
      return withSubject("Nueva oferta detectada", "Nueva oferta detectada")
    case "opportunity.verified":
      return withSubject("Oferta verificada", "Oferta verificada")
    case "company_target.created":
      return withSubject("Empresa añadida", "Empresa añadida")
    case "company_target.updated":
      return withSubject("Empresa actualizada", "Empresa actualizada")
    case "company.created":
      return withSubject("Empresa creada", "Empresa creada")
    case "company.enriched":
      return withSubject("Web de la empresa investigada", "Web de empresa investigada")
    case "hiring_signal.created":
      return "Señal de contratación detectada"
    case "contact_channel.created":
      return "Contacto añadido a una empresa"
    case "draft.created":
      return s ? `Borrador creado para ${s}` : "Borrador creado"
    case "draft.revised":
      return s ? `Borrador revisado para ${s}` : "Borrador revisado"
    case "approval.created":
      return "Envío aprobado"
    case "approval.rejected":
      return "Envío rechazado"
    case "communication.sent":
      return s ? `Correo enviado a ${s}` : "Correo enviado"
    case "communication.send_failed":
      return s ? `Falló el envío a ${s}` : "Falló el envío de un correo"
    case "communication.send_rejected":
      return "Envío bloqueado"
    case "application.created":
      return withSubject("Candidatura creada", "Candidatura creada")
    case "application.stage_changed": {
      const stage = item.detail ? (STAGE_LABEL[item.detail] ?? item.detail.toLowerCase()) : null
      return s && stage ? `Candidatura ${stage}: ${s}` : "Candidatura actualizada"
    }
    case "follow_up.created":
      return "Seguimiento programado"
    case "follow_up.status_changed":
      return item.detail === "DONE" ? "Seguimiento completado" : "Seguimiento omitido"
    case "search_definition.created":
      return withSubject("Búsqueda creada", "Búsqueda creada")
    case "search_definition.run_triggered":
      return withSubject("Búsqueda lanzada", "Búsqueda lanzada")
    case "resume.uploaded":
      return "CV subido"
    case "preferences.updated":
      return "Preferencias actualizadas"
    case "mail_account.connected":
      return "Cuenta de correo conectada"
    case "mail_account.expired":
      return "La cuenta de correo caducó"
    default:
      return item.action
  }
}

// Adónde lleva cada evento: la pantalla donde se puede actuar sobre ello.
export function activityHref(item: SummaryActivityItem): string | null {
  switch (item.entityType) {
    case "Application":
    case "FollowUpAction":
      return "/applications"
    case "CompanyTarget":
      return `/map?selected=${encodeURIComponent(item.entityId)}`
    case "Company":
      return item.subject ? `/companies?q=${encodeURIComponent(item.subject)}` : "/companies"
    case "JobOpportunity":
      return "/opportunities"
    case "OutreachDraft":
    case "OutreachApproval":
      return "/communications"
    case "SearchDefinition":
      return "/search"
    case "MailAccount":
      return "/settings"
    default:
      return null
  }
}

const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" })

export function relativeTime(iso: string, now: Date = new Date()): string {
  const diffSec = Math.round((new Date(iso).getTime() - now.getTime()) / 1000)
  const abs = Math.abs(diffSec)
  if (abs < 60) return "ahora mismo"
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute")
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour")
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), "day")
  return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" })
}

export interface SetupStep {
  label: string
  detail: string
  href: string
  done: boolean
}

// Guía de primeros pasos; solo se enseña mientras no hay ningún dato de trabajo.
export function setupSteps(setup: Summary["setup"]): SetupStep[] {
  return [
    { label: "Sube tu CV", detail: "Es la base para calcular el encaje con cada oferta.", href: "/profile", done: setup.hasResume },
    { label: "Revisa las fuentes de empleo", detail: "Elige de dónde buscar ofertas y empresas.", href: "/search", done: setup.hasSources },
    { label: "Lanza tu primera búsqueda", detail: "Aparecerán ofertas y empresas con su encaje.", href: "/search", done: setup.hasOpportunities || setup.hasCompanies },
    { label: "Conecta tu correo", detail: "Para aprobar envíos y ver las respuestas aquí.", href: "/settings", done: setup.hasMailAccount },
  ]
}

export function needsSetup(setup: Summary["setup"]) {
  return !setup.hasOpportunities && !setup.hasCompanies && !setup.hasApplications
}
