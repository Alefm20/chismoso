import type { AgentPlanStatus, AgentPlanStepStatus } from "@/lib/api/agent-plan-types";

// Etiquetas en español de planes, pasos y subagentes. Un solo módulo: la tarjeta,
// el grafo, el diálogo y la pestaña Planes dicen lo mismo.

export const planStatusLabel: Record<AgentPlanStatus, string> = {
  PROPOSED: "Pendiente de aprobar",
  APPROVED: "Aprobado",
  RUNNING: "En marcha",
  DONE: "Terminado",
  REJECTED: "Rechazado",
  FAILED: "Falló",
  EXPIRED: "Caducado",
  CANCELLED: "Cancelado",
  NEEDS_ATTENTION: "Necesita tu atención",
};

export const stepStatusLabel: Record<AgentPlanStepStatus, string> = {
  PENDING: "Pendiente",
  QUEUED: "En cola",
  RUNNING: "En marcha",
  DONE: "Hecho",
  DONE_WITH_CONCERNS: "Hecho con reservas",
  NEEDS_CONTEXT: "Necesita contexto",
  BLOCKED: "Bloqueado",
  FAILED: "Falló",
  SKIPPED: "Omitido",
  CANCELLED: "Cancelado",
};

export const reportStatusLabel: Record<string, string> = {
  DONE: "Hecho",
  DONE_WITH_CONCERNS: "Hecho con reservas",
  NEEDS_CONTEXT: "Necesita contexto",
  BLOCKED: "Bloqueado",
};

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

export function planBadgeVariant(status: AgentPlanStatus): BadgeVariant {
  if (status === "FAILED" || status === "NEEDS_ATTENTION") return "destructive";
  if (status === "RUNNING" || status === "APPROVED") return "default";
  if (status === "DONE") return "secondary";
  return "outline";
}

export function stepBadgeVariant(status: AgentPlanStepStatus): BadgeVariant {
  if (status === "FAILED" || status === "BLOCKED" || status === "NEEDS_CONTEXT") return "destructive";
  if (status === "RUNNING") return "default";
  if (status === "DONE" || status === "DONE_WITH_CONCERNS") return "secondary";
  return "outline";
}

export const subagentLabel: Record<string, string> = {
  "buscador-empleo": "Buscador de empleo",
  "buscador-empleadores": "Buscador de empleadores",
  "clasificador-clientes": "Clasificador de clientes",
  "investigador-web": "Investigador web",
  "evaluador-empresa": "Evaluador de empresa",
};

// Rol de cada subagente (mismo texto que el catálogo de la API).
export const subagentRole: Record<string, string> = {
  "buscador-empleo": "Encuentra y resume ofertas de empleo con las búsquedas ya configuradas.",
  "buscador-empleadores": "Busca empresas que podrían contratar a la persona según su stack.",
  "clasificador-clientes": "Clasifica negocios como posibles clientes para vender apps, webs o automatizaciones.",
  "investigador-web": "Investiga en fuentes públicas una empresa ya guardada y devuelve datos con fuente.",
  "evaluador-empresa": "Evalúa una empresa concreta como cliente o empleador y puntúa encaje y certeza.",
};

/** Nombre legible del subagente; un tipo nuevo sin etiqueta se muestra «humanizado». */
export function subagentName(type: string): string {
  if (subagentLabel[type]) return subagentLabel[type];
  const text = type.replace(/[-_]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Subagente";
}

const skillLabel: Record<string, string> = {
  "buscar-empleadores": "Buscar empleadores",
  "buscar-empleos": "Buscar empleos",
  "evaluar-empresa": "Evaluar empresa",
  "investigar-empresa": "Investigar empresa",
  "prospectar-clientes": "Prospectar clientes",
};

export function skillName(skill: string): string {
  return skillLabel[skill] ?? skill.replace(/[-_]+/g, " ");
}

// Duración legible: «45 s», «3 min 5 s», «1 h 2 min».
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 60)} h`;
}

// Acción en curso de un subagente, en lenguaje de la persona (la API manda el id de la tool).
const toolAction: Record<string, string> = {
  WebSearch: "Buscando en la web",
  WebFetch: "Leyendo una página",
  start_web_search: "Buscando en la web",
  finish_web_search: "Revisando resultados de la web",
  run_osm_search: "Buscando en el mapa",
  search_companies: "Consultando empresas guardadas",
  propose_companies: "Proponiendo empresas",
  create_company_target: "Guardando una empresa",
  update_company_target: "Actualizando una empresa",
  update_company_research: "Anotando la investigación",
  enrich_company: "Enriqueciendo una empresa",
  get_profile: "Leyendo tu perfil",
  list_categories: "Consultando categorías",
  list_search_definitions: "Consultando búsquedas",
  list_opportunities: "Consultando ofertas",
  trigger_search: "Lanzando una búsqueda",
  knowledge_context: "Consultando la memoria",
  knowledge_neighbors: "Consultando la memoria",
  research_offer: "Investigando una oferta",
  get_offer: "Leyendo una oferta",
  get_offer_research: "Leyendo la investigación de una oferta",
  list_saved_offers: "Consultando ofertas guardadas",
  add_manual_offer: "Guardando una oferta",
};

export function actionLabel(tool: string | null | undefined): string | null {
  if (!tool) return null;
  const id = tool.replace(/^mcp__[^_]+__/, "");
  return `${toolAction[id] ?? "Trabajando"}…`;
}
