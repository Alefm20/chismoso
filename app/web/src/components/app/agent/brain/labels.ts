import type {
  KnowledgeLayer,
  KnowledgeOrigin,
  KnowledgeStatus,
} from "@/lib/api/knowledge-types"

export const STATUS_LABELS: Record<KnowledgeStatus, string> = {
  CONFIRMED: "Confirmado",
  INFERRED: "Inferido",
  PENDING: "Pendiente",
  REJECTED: "Rechazado",
  OBSOLETE: "Obsoleto",
}

// Clases con tokens del tema (claro/oscuro) para badge, barra y nodo del grafo.
export const STATUS_STYLES: Record<KnowledgeStatus, { badge: string; bar: string; border: string }> = {
  CONFIRMED: {
    badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    bar: "bg-emerald-500",
    border: "border-emerald-500",
  },
  INFERRED: {
    badge: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    bar: "bg-sky-500",
    border: "border-sky-500",
  },
  PENDING: {
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    bar: "bg-amber-500",
    border: "border-amber-500",
  },
  REJECTED: {
    badge: "bg-destructive/10 text-destructive dark:bg-destructive/20",
    bar: "bg-destructive",
    border: "border-destructive",
  },
  OBSOLETE: {
    badge: "bg-muted text-muted-foreground",
    bar: "bg-muted-foreground/50",
    border: "border-muted-foreground/50",
  },
}

export const LAYER_LABELS: Record<KnowledgeLayer, string> = {
  SEMANTIC: "Semántica",
  EPISODIC: "Episódica",
  STRATEGIC: "Estratégica",
}

export const LAYER_DESCRIPTIONS: Record<KnowledgeLayer, string> = {
  SEMANTIC: "Qué sabemos: hechos del perfil, tecnologías, preferencias y empresas.",
  EPISODIC: "Qué pasó: búsquedas, ejecuciones, oportunidades y candidaturas.",
  STRATEGIC: "Qué hemos aprendido: conclusiones y aprendizajes del proceso.",
}

export const LAYER_STYLES: Record<KnowledgeLayer, string> = {
  SEMANTIC: "bg-primary",
  EPISODIC: "bg-sky-500",
  STRATEGIC: "bg-violet-500",
}

export const ORIGIN_LABELS: Record<KnowledgeOrigin, string> = {
  USER: "Tú",
  DOCUMENT: "Documento",
  ACTIVITY: "Actividad",
  AGENT: "Agente",
  SYSTEM: "Sistema",
}

export const ORIGIN_EXPLANATIONS: Record<KnowledgeOrigin, string> = {
  USER: "Lo introdujiste o lo confirmaste tú directamente.",
  DOCUMENT: "Se extrajo de un documento que subiste (por ejemplo, tu CV).",
  ACTIVITY: "Se registró a partir de la actividad en la aplicación (búsquedas, candidaturas…).",
  AGENT: "Lo propuso el agente al analizar tu información.",
  SYSTEM: "Lo dedujo el sistema automáticamente a partir de otros datos.",
}

export const TYPE_LABELS: Record<string, string> = {
  Person: "Persona",
  Technology: "Tecnología",
  Skill: "Habilidad",
  Experience: "Experiencia",
  Education: "Formación",
  Language: "Idioma",
  Project: "Proyecto",
  Achievement: "Logro",
  Link: "Enlace",
  Preference: "Preferencia",
  Exclusion: "Exclusión",
  Goal: "Objetivo",
  Company: "Empresa",
  Opportunity: "Oportunidad",
  Application: "Candidatura",
  Search: "Búsqueda",
  SearchRun: "Ejecución de búsqueda",
  Source: "Fuente",
  Learning: "Aprendizaje",
  Plan: "Plan",
  PlanOutcome: "Resultado de plan",
}

export const KNOWLEDGE_TYPES = Object.keys(TYPE_LABELS)

export const RELATION_LABELS: Record<string, string> = {
  ACHIEVED: "logró",
  APPLIED_TO: "se postuló a",
  AT_COMPANY: "en la empresa",
  BUILT: "construyó",
  EXCLUDES: "excluye",
  FOUND: "encontró",
  HAS_EDUCATION: "tiene formación",
  HAS_EXPERIENCE: "tiene experiencia",
  HAS_LINK: "tiene enlace",
  HAS_SKILL: "tiene habilidad",
  LEARNED_FROM: "aprendido de",
  PREFERS: "prefiere",
  PRODUCED: "produjo",
  PURSUES: "persigue",
  RELATES_TO: "relacionado con",
  SEARCHED: "buscó",
  SPEAKS: "habla",
  TARGETS: "apunta a",
  USED_SOURCE: "usó la fuente",
  USES_TECHNOLOGY: "usa la tecnología",
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "knowledge.node.created": "Creado",
  "knowledge.node.confirm": "Confirmado",
  "knowledge.node.correct": "Corregido",
  "knowledge.node.reject": "Rechazado",
  "knowledge.node.obsolete": "Marcado obsoleto",
}

export const ACTOR_LABELS: Record<string, string> = {
  USER: "Tú",
  AGENT: "Agente",
  SYSTEM: "Sistema",
}

export function typeLabel(type: string) {
  return TYPE_LABELS[type] ?? type
}

export function relationLabel(relation: string) {
  return RELATION_LABELS[relation] ?? relation.toLowerCase().replaceAll("_", " ")
}

export function refEntityHref(refEntityType: string | null, label: string): string | null {
  switch (refEntityType) {
    case "Company":
      return `/companies?q=${encodeURIComponent(label)}`
    case "JobOpportunity":
      return "/opportunities"
    case "Application":
      return "/applications"
    case "ProfessionalFact":
      return "/profile"
    case "SearchDefinition":
      return "/search"
    default:
      return null
  }
}

const dateTimeFormat = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "medium",
  timeStyle: "short",
})

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—"
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : dateTimeFormat.format(d)
}
