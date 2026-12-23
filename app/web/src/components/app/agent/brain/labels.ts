import { formatZonedDateTime } from "@/lib/date"
import { actorName } from "@/lib/format/actor"
import type {
  KnowledgeAuditEvent,
  KnowledgeLayer,
  KnowledgeNodeSummary,
  KnowledgeOverview,
  KnowledgeStatus,
} from "@/lib/api/knowledge-types"

/** Lo que hay en `map` para un código de la API; nunca lo heredado de Object. */
const known = <T>(map: Record<string, T>, code: string): T | undefined => (Object.hasOwn(map, code) ? map[code] : undefined)

export const STATUS_LABELS: Record<KnowledgeStatus, string> = {
  CONFIRMED: "Confirmado",
  INFERRED: "Deducido",
  PENDING: "Por confirmar",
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
  SEMANTIC: "Lo que sabemos",
  EPISODIC: "Lo que ha pasado",
  STRATEGIC: "Lo que hemos aprendido",
}

export const LAYER_DESCRIPTIONS: Record<KnowledgeLayer, string> = {
  SEMANTIC: "Hechos de la empresa, del mercado y de sus preferencias.",
  EPISODIC: "Conversaciones, planes y cambios de precio.",
  STRATEGIC: "Conclusiones y decisiones.",
}

export const LAYER_STYLES: Record<KnowledgeLayer, string> = {
  SEMANTIC: "bg-primary",
  EPISODIC: "bg-sky-500",
  STRATEGIC: "bg-violet-500",
}

export const statusLabel = (status: string) => known(STATUS_LABELS, status) ?? "Sin estado"
export const statusStyle = (status: string) => known(STATUS_STYLES, status) ?? STATUS_STYLES.OBSOLETE
export const layerLabel = (layer: string) => known(LAYER_LABELS, layer) ?? "Otros"

const ORIGIN_LABELS: Record<string, string> = {
  USER: "Una persona",
  DOCUMENT: "Un documento",
  ACTIVITY: "La actividad en Chismoso",
  AGENT: "El asistente",
  SYSTEM: "El sistema",
}

const ORIGIN_EXPLANATIONS: Record<string, string> = {
  USER: "Lo escribió o lo corrigió una persona de la empresa.",
  DOCUMENT: "Salió de un documento.",
  ACTIVITY: "Se guardó con lo que pasa en la aplicación: conversaciones, planes y precios.",
  AGENT: "Lo propuso el asistente.",
  SYSTEM: "Lo añadió Chismoso con otros datos que ya tenía.",
}

/** De dónde salió. Con el historial se sabe qué persona fue; sin él, «Una persona». */
export function originName(origin: string, history: KnowledgeAuditEvent[] = [], myId: string | null = null) {
  const last = origin === "USER" ? history.find((h) => h.action === "knowledge.node.correct") : undefined
  return last ? actorName(last, myId) : (known(ORIGIN_LABELS, origin) ?? "Origen sin identificar")
}

export function originExplanation(origin: string, history: KnowledgeAuditEvent[], myId: string | null) {
  if (originName(origin, history, myId) === "Tú") return "Lo escribiste o lo corregiste tú."
  return known(ORIGIN_EXPLANATIONS, origin) ?? "No consta de dónde salió."
}

const OTHER_GROUP = "Otros"
const OTHER_TYPE = "Otro dato"

// Tipos por grupo, en el orden en que se enseñan. En mayúsculas, los fijados en S12-A
// (DOC-049); los demás, los que la API ya guarda. labels.test.ts comprueba que no falta ninguno.
const TYPE_GROUPS: Record<string, Record<string, string>> = {
  "La empresa": {
    COMPANY_SELF: "Nuestra empresa",
    Person: "Nuestra empresa",
    Goal: "Objetivo",
    Preference: "Preferencia",
    PREFERENCE: "Preferencia",
    Exclusion: "Lo que no queremos",
    Skill: "Habilidad",
    Technology: "Tecnología",
    Language: "Idioma",
  },
  Mercado: {
    MARKET: "Mercado",
    COMPETITOR: "Competencia",
    PRICE_EVENT: "Cambio de precio",
    TREND: "Tendencia",
    REPORT: "Informe de mercado",
  },
  Productos: { PRODUCT: "Producto", CATEGORY: "Categoría", BRAND: "Marca" },
  "Recogida de precios": { CHANNEL: "Sitio de donde se leen precios", RECIPE: "Forma de leer un sitio" },
  "Decisiones y aprendizajes": { DECISION: "Decisión", FACT: "Hecho", Learning: "Aprendizaje" },
  Actividad: {
    CONVERSATION: "Conversación",
    Plan: "Plan",
    PLAN: "Plan",
    PlanOutcome: "Resultado de un plan",
  },
}

export const TYPE_LABELS: Record<string, string> = Object.assign({}, ...Object.values(TYPE_GROUPS))

/** Nombre del tipo; uno que la web aún no conoce lleva un nombre genérico, nunca su código. */
export function typeLabel(type: string) {
  return known(TYPE_LABELS, type) ?? OTHER_TYPE
}

/** Los tipos dados, por grupo y en orden; los desconocidos, al final. */
export function groupTypes(types: string[]): { group: string; types: string[] }[] {
  const groups = Object.entries(TYPE_GROUPS).map(([group, labels]) => ({
    group,
    types: Object.keys(labels).filter((t) => types.includes(t)),
  }))
  groups.push({ group: OTHER_GROUP, types: types.filter((t) => !Object.hasOwn(TYPE_LABELS, t)) })
  return groups.filter((g) => g.types.length > 0)
}

export type TypeCount = { group: string; label: string; total: number; byStatus: Partial<Record<KnowledgeStatus, number>> }

/** Recuento por nombre visible: lo que se llama igual va en una sola fila. */
export function countByLabel(byType: KnowledgeOverview["byType"]): TypeCount[] {
  return groupTypes(byType.map((r) => r.type)).flatMap(({ group, types }) => {
    const rows = new Map<string, TypeCount>()
    for (const type of types) {
      const source = byType.find((r) => r.type === type)!
      const label = typeLabel(type)
      const row = rows.get(label) ?? { group, label, total: 0, byStatus: {} }
      row.total += source.total
      for (const [status, n] of Object.entries(source.byStatus) as [KnowledgeStatus, number][]) {
        row.byStatus[status] = (row.byStatus[status] ?? 0) + n
      }
      rows.set(label, row)
    }
    return [...rows.values()]
  })
}

/** Nombre de un dato. La raíz de la memoria se guarda como «Yo», pero es de toda la empresa. */
export function nodeName(node: Pick<KnowledgeNodeSummary, "type" | "key" | "label">) {
  return node.type === "Person" && node.key === "me" ? "Nuestra empresa" : node.label
}

/** La memoria cuelga de este dato: no se confirma ni se rechaza. */
export const isRoot = (type: string) => type === "Person" || type === "COMPANY_SELF"

const RELATED = "relacionado con"

// Cada relación, leída desde el dato que la tiene y desde el otro.
export const RELATION_LABELS: Record<string, { out: string; in: string }> = {
  OFFERS: { out: "ofrece", in: "lo ofrece" },
  SELLS: { out: "vende", in: "lo vende" },
  COMPETES_WITH: { out: "compite con", in: "compite con" },
  EQUIVALENT_TO: { out: "equivale a", in: "equivale a" },
  BELONGS_TO: { out: "forma parte de", in: "incluye" },
  READS_FROM: { out: "lee precios de", in: "lo lee" },
  CHANGED_PRICE: { out: "cambió el precio de", in: "su precio cambió en" },
  SUPPORTS: { out: "respalda", in: "lo respalda" },
  DERIVED_FROM: { out: "sale de", in: "de aquí sale" },
  MENTIONS: { out: "menciona", in: "lo menciona" },
  HAS_SKILL: { out: "tiene la habilidad", in: "habilidad de" },
  USES_TECHNOLOGY: { out: "usa", in: "lo usa" },
  SPEAKS: { out: "habla", in: "lo habla" },
  PREFERS: { out: "prefiere", in: "preferencia de" },
  EXCLUDES: { out: "no quiere", in: "descartado por" },
  PURSUES: { out: "quiere conseguir", in: "objetivo de" },
  LEARNED_FROM: { out: "aprendió", in: "aprendizaje de" },
  RELATES_TO: { out: RELATED, in: RELATED },
  PRODUCED: { out: "dio como resultado", in: "resultado de" },
}

export function relationLabel(relation: string, direction: "out" | "in" = "out") {
  return known(RELATION_LABELS, relation)?.[direction] ?? RELATED
}

export const historyLabel = (action: string) =>
  known(
    {
      "knowledge.node.created": "Añadido",
      "knowledge.node.reproposed": "Propuesto otra vez",
      "knowledge.node.confirm": "Confirmado",
      "knowledge.node.correct": "Corregido",
      "knowledge.node.reject": "Rechazado",
      "knowledge.node.obsolete": "Marcado como obsoleto",
    },
    action,
  ) ?? "Cambio"

export const sourceEventLabel = (type: string) =>
  known({ PLAN_CHANGED: "Cambió un plan", KNOWLEDGE_PROPOSED: "Lo propuso el asistente" }, type) ?? "Novedad registrada"

/** Con la hora de Cuba, como el resto de la aplicación. */
export function formatDateTime(value: string | null | undefined) {
  return (value && formatZonedDateTime(value, "America/Havana")) || "—"
}
