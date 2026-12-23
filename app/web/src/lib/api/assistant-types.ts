// Tipos y utilidades del asistente (DEC-042 S4). Contrato: findwork-api
// src/assistant (eventos SSE normalizados de `claude -p`).

import { AGENT_PLAN_STATUSES, type AgentPlanStatus } from "./agent-plan-types";

export type AssistantObjective = "EMPLOYER" | "CLIENT" | "JOBS";

// Contexto opcional de una sesión: lo traen las conversaciones creadas con el
// antiguo formulario guiado; las nuevas (chat en blanco) lo tienen vacío.
export interface AssistantContext {
  objective: AssistantObjective;
  sector?: string;
  zone?: string;
  technologies: string[];
  notes?: string;
}

export type AssistantSessionStatus = "IDLE" | "RUNNING" | "ERROR";
export type AssistantMessageRole = "USER" | "ASSISTANT" | "TOOL" | "SYSTEM";

export interface AssistantCompanyCard {
  name: string;
  website?: string;
  city?: string;
  country?: string;
  industry?: string;
  reason?: string;
  relationship?: string;
  companyId?: string;
  targetId?: string;
  created: boolean;
}

// S7 · Propuesta a la memoria (propose_knowledge). Queda PENDING hasta que la
// persona la confirma (RULE-016); `known` = ya estaba decidida.
export interface AssistantKnowledgeCard {
  id: string;
  type: string;
  label: string;
  status: string;
  known: boolean;
}

// Bloque rico del chat: `kind` decide qué componente lo pinta
// (components/assistant/cards) y `data` lo valida la API.
export interface AssistantBlock {
  kind: string;
  data: Record<string, unknown>;
}

export type ProposalStatus =
  "PENDING" | "CONFIRMED" | "REJECTED" | "EXPIRED" | "FAILED";

// Acción que el asistente propone y solo la persona ejecuta (tarjeta con
// Confirmar / Rechazar). `destructive` = no se puede deshacer.
export interface ProposalBlockData {
  id: string;
  tool: string;
  summary: string;
  risk: "write" | "destructive";
  status: ProposalStatus;
  expiresAt: string | null;
  error: string | null;
}

const PROPOSAL_STATUSES = new Set<string>([
  "PENDING",
  "CONFIRMED",
  "REJECTED",
  "EXPIRED",
  "FAILED",
]);

/** Valida el `data` de un bloque `proposal` antes de pintarlo. */
export function asProposal(
  data: Record<string, unknown>,
): ProposalBlockData | null {
  const { id, tool, summary, risk, status, expiresAt, error } = data;
  if (
    typeof id !== "string" ||
    typeof summary !== "string" ||
    typeof status !== "string" ||
    !PROPOSAL_STATUSES.has(status) ||
    (risk !== "write" && risk !== "destructive")
  )
    return null;
  return {
    id,
    tool: typeof tool === "string" ? tool : "",
    summary,
    risk,
    status: status as ProposalStatus,
    expiresAt: typeof expiresAt === "string" ? expiresAt : null,
    error: typeof error === "string" ? error : null,
  };
}

// Tarjeta de un plan con subagentes (propose_plan). El estado real se pide a
// GET /agent-plans/:id al montar la tarjeta; aquí solo lo que trae el bloque.
export interface PlanBlockData {
  planId: string;
  hash: string;
  title: string;
  status: AgentPlanStatus;
}

/** Valida el `data` de un bloque `plan` antes de pintarlo. */
export function asPlanBlock(data: Record<string, unknown>): PlanBlockData | null {
  const { planId, hash, title, status } = data;
  if (
    typeof planId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(planId) ||
    typeof hash !== "string" ||
    !/^[0-9a-f]{64}$/i.test(hash) ||
    typeof title !== "string" ||
    !title ||
    typeof status !== "string" ||
    !(AGENT_PLAN_STATUSES as readonly string[]).includes(status)
  )
    return null;
  return { planId, hash, title, status: status as AgentPlanStatus };
}

// Uso de un turno (lo mide `claude -p`); solo informativo.
export interface AssistantUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costUsd: number | null;
  models: string[];
}

// Ámbito del chat: qué puede hacer según la pantalla (GET /assistant/scopes).
export interface AssistantScopeInfo {
  key: string;
  label: string;
  paths: string[];
  suggestions: string[];
  tools: string[];
  /** Skills que el ámbito puede cargar (menú «/»). */
  skills?: { name: string; description: string }[];
}

// Tarjeta del chat vacío: `label` se ve, `prompt` es lo que se envía.
export interface AssistantSuggestion {
  label: string;
  prompt: string;
}

// GET /assistant/suggestions: según la actividad en `all` y `summary`.
export interface AssistantSuggestions {
  scope: string;
  suggestions: AssistantSuggestion[];
}

export interface AssistantModelInfo {
  id: string;
  label: string;
  tier: "fast" | "balanced" | "deep";
  hint: string;
}

export interface AssistantScopes {
  scopes: AssistantScopeInfo[];
  models: AssistantModelInfo[];
  defaultModel: string;
}

export interface AssistantSessionSummary {
  id: string;
  title: string;
  status: AssistantSessionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantMessage {
  id: string;
  role: AssistantMessageRole;
  content: string;
  toolName: string | null;
  data: {
    companies?: AssistantCompanyCard[];
    knowledge?: AssistantKnowledgeCard[];
    isError?: boolean;
    code?: string;
    usage?: AssistantUsage;
    model?: string;
    blocks?: AssistantBlock[];
    attachments?: { id: string; name: string; mime: string }[];
  } | null;
  createdAt: string;
}

export interface AssistantSession extends AssistantSessionSummary {
  context: AssistantContext | Record<string, never>;
  claudeSessionId: string | null;
  /** Ámbito fijo de la conversación (`all` en las anteriores al ámbito). */
  scope: string;
  model: string | null;
  messages: AssistantMessage[];
}

export interface AssistantStatus {
  enabled: boolean;
  running: string | null;
}

export type AssistantEvent =
  | { type: "text"; delta: string }
  | { type: "tool_use"; id: string; name: string; summary: string }
  | {
      type: "tool_result";
      id: string;
      name: string;
      isError: boolean;
      summary: string;
    }
  | { type: "companies"; companies: AssistantCompanyCard[] }
  | { type: "knowledge"; items: AssistantKnowledgeCard[] }
  | { type: "block"; kind: string; data: Record<string, unknown> }
  | {
      type: "done";
      claudeSessionId?: string;
      usage?: AssistantUsage;
      model?: string;
    }
  | { type: "error"; message: string; code?: string };

export const ASSISTANT_MESSAGE_MAX_CHARS = 4000;

// Tools que cambian datos que se ven en pantallas del dashboard: al terminar
// el turno se refresca la pantalla para que el cambio aparezca sin recargar.
export const DATA_CHANGING_TOOLS = new Set([
  "create_fact",
  "update_preferences",
  "add_technology",
  "update_skills",
  "create_company_target",
  "update_company_target",
  "run_osm_search",
  "enrich_company",
  "trigger_search",
  // Correo: crean o cambian borradores y candidaturas que se ven en Comunicaciones, Empresas y Candidaturas.
  "prepare_outreach_email",
  "prepare_application",
  "preview_application_email",
  "revise_email_draft",
]);

export const toolLabel: Record<string, string> = {
  system_health: "Comprobando la API",
  get_profile: "Leyendo tu perfil",
  search_companies: "Buscando en tus empresas",
  propose_companies: "Preparando propuestas",
  create_company_target: "Guardando empresa",
  run_osm_search: "Lanzando búsqueda en mapa",
  enrich_company: "Investigando la web de la empresa",
  knowledge_context: "Consultando la memoria",
  knowledge_neighbors: "Explorando la memoria",
  propose_knowledge: "Proponiendo a la memoria",
  propose_review_fact: "Preparando una propuesta",
  propose_delete_fact: "Preparando una propuesta",
  propose_delete_resume: "Preparando una propuesta",
  // Paquete «correo».
  list_communications: "Revisando tus correos",
  get_email_draft: "Leyendo el borrador",
  revise_email_draft: "Editando el borrador",
  propose_discard_email_draft: "Preparando una propuesta",
  // Seguimiento de planes con subagentes.
  list_active_plans: "Revisando los subagentes",
  get_plan_status: "Consultando el plan",
  get_plan_step_log: "Leyendo lo que hizo el subagente",
  propose_cancel_plan: "Preparando una propuesta",
  list_resumes: "Consultando tus CV",
  get_resume_brief: "Revisando qué falta para tu CV",
  update_resume_brief: "Anotando en la ficha de tu CV",
  get_resume_draft: "Revisando tu borrador de CV",
  save_resume_draft: "Guardando el borrador de tu CV",
  propose_resume_version: "Preparando una versión de tu CV",
  read_resume: "Leyendo tu CV",
  list_facts: "Revisando tus hechos",
  get_preferences: "Leyendo tus preferencias",
  list_technologies: "Buscando en el catálogo de tecnologías",
  list_skills: "Leyendo tu stack",
  suggest_skills: "Buscando tecnologías en tu CV",
  create_fact: "Registrando un hecho",
  update_preferences: "Actualizando tus preferencias",
  add_technology: "Añadiendo una tecnología",
  update_skills: "Actualizando tu stack",
  Skill: "Cargando la skill",
  WebSearch: "Buscando en la web",
  WebFetch: "Leyendo una página web",
};

// Parser incremental de text/event-stream: acumula hasta "\n\n".
export function createSseParser() {
  let buffer = "";
  return (chunk: string): AssistantEvent[] => {
    buffer += chunk.replace(/\r\n/g, "\n");
    const events: AssistantEvent[] = [];
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const data = block
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      try {
        events.push(JSON.parse(data) as AssistantEvent);
      } catch {
        // bloque corrupto: se ignora
      }
    }
    return events;
  };
}

const STORAGE_KEY = "findwork.assistant.sessionId";

// Storage puede no existir o lanzar (modo privado, cuotas): nunca rompe la UI.
export function readStoredSessionId(
  storage: Storage | undefined,
): string | null {
  try {
    return storage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeStoredSessionId(
  storage: Storage | undefined,
  id: string | null,
) {
  try {
    if (id) storage?.setItem(STORAGE_KEY, id);
    else storage?.removeItem(STORAGE_KEY);
  } catch {
    // ignorado
  }
}

// --- Ámbitos y modelos ------------------------------------------------------

export const FALLBACK_SCOPE = "all";

/**
 * Ámbito de una ruta del dashboard: la coincidencia más larga entre las rutas
 * de cada ámbito (`/profile` cubre `/profile/stack`; `/` solo coincide
 * exacta). Sin coincidencia, o sin datos aún, cae en `all`.
 */
export function resolveScope(
  pathname: string | null | undefined,
  scopes: AssistantScopeInfo[],
): string {
  if (!pathname) return FALLBACK_SCOPE;
  let best: { key: string; len: number } | null = null;
  for (const scope of scopes) {
    for (const p of scope.paths) {
      const hit =
        p === "/"
          ? pathname === "/"
          : pathname === p || pathname.startsWith(p + "/");
      if (hit && (!best || p.length > best.len))
        best = { key: scope.key, len: p.length };
    }
  }
  return best?.key ?? FALLBACK_SCOPE;
}

export function modelLabel(
  id: string | null | undefined,
  models: AssistantModelInfo[],
): string | null {
  if (!id) return null;
  return models.find((m) => m.id === id)?.label ?? id;
}

const numberFormat = new Intl.NumberFormat("es-ES");

/** «6.265 de contexto · 12 de salida · $0,0014» (el contexto incluye la caché). */
export function formatUsage(usage: AssistantUsage): string {
  const context =
    usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
  const parts = [
    numberFormat.format(context) + " de contexto",
    numberFormat.format(usage.outputTokens) + " de salida",
  ];
  if (usage.costUsd !== null)
    parts.push("$" + usage.costUsd.toFixed(4).replace(".", ","));
  return parts.join(" · ");
}
