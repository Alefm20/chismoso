// Tipos y utilidades del asistente (DEC-042 S4). Contrato: app/api
// src/assistant (eventos SSE normalizados de `claude -p`).

import { AGENT_PLAN_STATUSES, type AgentPlanStatus } from "./agent-plan-types";

export type AssistantSessionStatus = "IDLE" | "RUNNING" | "ERROR";
export type AssistantMessageRole = "USER" | "ASSISTANT" | "TOOL" | "SYSTEM";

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

type ProposalPerson = { id: string; name: string | null } | null;

/**
 * Propuesta tal como la ve una persona (GET /assistant/proposals). El bloque del chat no
 * trae nada de esto: hay que pedirla por su id para saber si se puede confirmar.
 */
export interface ProposalView extends ProposalBlockData {
  createdAt: string;
  decidedAt: string | null;
  requestedBy: ProposalPerson;
  decidedBy: ProposalPerson;
  mine: boolean;
  /** Falso también si caducó o ya se decidió. */
  canConfirm: boolean;
  canReject: boolean;
}

export const isProposalView = (p: ProposalBlockData): p is ProposalView => "canConfirm" in p;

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
  context: Record<string, unknown>;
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

/** Lo que se lee mientras el asistente usa una tool. Una tool nueva necesita su línea aquí y en `TOOL_ABILITY`. */
const TOOL_LABEL: Record<string, string> = {
  system_health: "Comprobando la API",
  knowledge_context: "Consultando la memoria",
  knowledge_neighbors: "Explorando la memoria",
  propose_knowledge: "Proponiendo a la memoria",
  // Planes con subagentes.
  propose_plan: "Preparando un plan",
  list_active_plans: "Revisando los subagentes",
  get_plan_status: "Consultando el plan",
  get_plan_step_log: "Leyendo lo que hizo el subagente",
  propose_cancel_plan: "Preparando una propuesta",
  list_users: "Mirando quién tiene acceso",
  search_audit: "Buscando en la auditoría",
  get_market_study: "Mirando el estudio de mercado",
  get_most_offered: "Mirando lo más ofrecido",
  get_trends: "Mirando cómo cambian los precios",
  compare_product_market: "Comparando con el mercado",
  save_market_report: "Preparando una propuesta",
  search_products: "Buscando productos",
  get_product: "Mirando el producto",
  list_product_categories: "Mirando las categorías",
  propose_product: "Preparando una propuesta",
  propose_product_update: "Preparando una propuesta",
  list_rate_series: "Mirando las tasas",
  get_rate: "Mirando la tasa",
  convert_amount: "Convirtiendo el importe",
  propose_rate: "Preparando una propuesta",
  search_competitors: "Buscando competencias",
  get_competitor: "Mirando la competencia",
  propose_competitor: "Preparando una propuesta",
  update_competitor: "Preparando una propuesta",
  search_offers: "Buscando ofertas",
  get_offer: "Mirando la oferta",
  get_price_history: "Mirando el historial de precios",
  propose_offer: "Preparando una propuesta",
  list_match_queue: "Mirando la cola de emparejar",
  suggest_matches: "Buscando productos equivalentes",
  propose_match: "Preparando una propuesta",
  list_channels: "Mirando los canales",
  list_runs: "Mirando las lecturas",
  get_run: "Mirando la lectura",
  get_recipe: "Mirando la receta",
  trigger_collection: "Preparando una propuesta",
  get_store_status: "Mirando la conexión con la tienda",
  search_store_products: "Buscando en la tienda",
  get_store_product_history: "Mirando la evolución en la tienda",
  trigger_store_sync: "Preparando una propuesta",
  read_page: "Leyendo la página",
  save_recipe_draft: "Guardando un borrador de receta",
  test_recipe: "Probando la receta",
  propose_recipe_activation: "Preparando una propuesta",
  propose_web_channel: "Preparando una propuesta",
  get_summary: "Mirando el resumen",
  list_notifications: "Leyendo los avisos",
  list_scheduled_agents: "Mirando los agentes programados",
  propose_scheduled_agent: "Preparando una propuesta",
  // Corregir, archivar y recuperar.
  list_archived_products: "Buscando entre los productos archivados",
  list_archived_offers: "Buscando entre las ofertas archivadas",
  list_archived_channels: "Mirando los canales archivados",
  propose_archive_competitor: "Preparando una propuesta",
  propose_archive_product: "Preparando una propuesta",
  propose_archive_offer: "Preparando una propuesta",
  propose_archive_channel: "Preparando una propuesta",
  propose_offer_update: "Preparando una propuesta",
  propose_channel_update: "Preparando una propuesta",
  propose_match_rejection: "Preparando una propuesta",
  propose_knowledge_update: "Preparando una propuesta",
  Skill: "Cargando la skill",
  WebSearch: "Buscando en la web",
  WebFetch: "Leyendo una página web",
};

/** Lo que permite cada tool, para completar «Aquí puedo…». Varias pueden decir lo mismo. */
const TOOL_ABILITY: Record<string, string> = {
  knowledge_context: "consultar la memoria",
  knowledge_neighbors: "consultar la memoria",
  propose_knowledge: "proponer datos para la memoria",
  propose_plan: "preparar planes de trabajo",
  list_active_plans: "contarte cómo van los planes",
  get_plan_status: "contarte cómo van los planes",
  get_plan_step_log: "contarte cómo van los planes",
  propose_cancel_plan: "proponer que se cancele un plan",
  list_users: "ver quién tiene acceso",
  search_audit: "buscar en la auditoría",
  get_market_study: "explicar el estudio de mercado",
  get_most_offered: "explicar el estudio de mercado",
  get_trends: "explicar el estudio de mercado",
  compare_product_market: "comparar un producto con el mercado",
  save_market_report: "proponer que se guarde un informe",
  search_products: "buscar productos",
  get_product: "buscar productos",
  list_product_categories: "buscar productos",
  propose_product: "proponer cambios en los productos",
  propose_product_update: "proponer cambios en los productos",
  list_rate_series: "consultar las tasas",
  get_rate: "consultar las tasas",
  convert_amount: "convertir importes",
  propose_rate: "proponer una tasa",
  search_competitors: "consultar las competencias",
  get_competitor: "consultar las competencias",
  propose_competitor: "proponer cambios en las competencias",
  update_competitor: "proponer cambios en las competencias",
  search_offers: "consultar ofertas y precios",
  get_offer: "consultar ofertas y precios",
  get_price_history: "consultar ofertas y precios",
  propose_offer: "proponer una oferta",
  list_match_queue: "revisar la cola de emparejar",
  suggest_matches: "revisar la cola de emparejar",
  propose_match: "proponer uniones",
  list_channels: "explicar cómo va la lectura de precios",
  list_runs: "explicar cómo va la lectura de precios",
  get_run: "explicar cómo va la lectura de precios",
  get_recipe: "explicar cómo va la lectura de precios",
  trigger_collection: "proponer que se lea un canal",
  get_store_status: "consultar la tienda TioDomin",
  search_store_products: "consultar la tienda TioDomin",
  get_store_product_history: "consultar la tienda TioDomin",
  trigger_store_sync: "proponer que se lea la tienda",
  read_page: "preparar la lectura de una web",
  save_recipe_draft: "preparar la lectura de una web",
  test_recipe: "preparar la lectura de una web",
  propose_recipe_activation: "proponer activar una receta",
  propose_web_channel: "proponer seguir una web nueva",
  get_summary: "resumir qué cambió y qué está pendiente",
  list_notifications: "leer tus avisos",
  list_scheduled_agents: "ver los agentes programados",
  propose_scheduled_agent: "proponer un agente programado",
  list_archived_products: "buscar productos",
  list_archived_offers: "consultar ofertas y precios",
  list_archived_channels: "explicar cómo va la lectura de precios",
  propose_archive_competitor: "proponer cambios en las competencias",
  propose_archive_product: "proponer cambios en los productos",
  propose_archive_offer: "proponer corregir o archivar ofertas",
  propose_archive_channel: "proponer pausar, cambiar o archivar un canal",
  propose_offer_update: "proponer corregir o archivar ofertas",
  propose_channel_update: "proponer pausar, cambiar o archivar un canal",
  propose_match_rejection: "proponer que se rechace una sugerencia",
  propose_knowledge_update: "proponer cambios en la memoria",
};

const isProposal = (tool: string) => tool.startsWith("propose_");

/** Una tool que la web aún no conoce no enseña su nombre interno. */
export const toolLabel = (tool: string) => TOOL_LABEL[tool] ?? (isProposal(tool) ? "Preparando una propuesta" : "Consultando datos");

/** Lo que una persona puede pedir en una pantalla, sin repetir. `tools` ya viene filtrado por persona. */
export function abilitiesOf(tools: readonly string[]): string[] {
  const known = tools.filter((t) => t !== "system_health").map((t) => TOOL_ABILITY[t] ?? (isProposal(t) ? "proponer cambios" : "consultar los datos de esta pantalla"));
  return [...new Set(known)];
}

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
 * de cada ámbito (`/settings` cubre `/settings/roles`; `/` solo coincide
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
