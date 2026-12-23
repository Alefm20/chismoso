import { TOOL_CATALOG, type ToolDef } from '../assistant/tools/tool-catalog.js';
import type { ToolingOverride } from '../assistant/runtime/claude-args.js';
import { ALL_SKILLS, type SkillName } from '../assistant/scopes/scope-skills.js';
import type { AgentGoalKind } from '../../generated/prisma/client.js';
import type { ActionType, AutonomyPolicies } from '../../core/system-settings/system-settings.schemas.js';

// Tools de escritura que el agente autónomo puede usar, por tipo de acción.
// Solo se exponen si la política de esa acción es AUTONOMOUS en este momento.
// Salen del catálogo (`action`). Hoy ninguna: el agente autónomo solo lee, busca en
// la web y sugiere.
export const ACTION_TOOLS: Partial<Record<ActionType, readonly string[]>> = {};
for (const { id, risk, action } of TOOL_CATALOG) {
  if (risk === 'write' && action) ACTION_TOOLS[action] = [...(ACTION_TOOLS[action] ?? []), id];
}

// Lectura útil para decidir.
const READ_TOOLS = ['system_health', 'knowledge_context', 'knowledge_neighbors'];

// Además, cada tipo lee lo suyo y solo puede escribir propuestas, que decide una persona,
// y borradores de receta, que no leen nada hasta que una persona los aprueba.
// Las que aún no existan se suman solas cuando entren en el catálogo.
const TOOLS_BY_KIND: Record<AgentGoalKind, readonly string[]> = {
  CLIENT: [],
  VIGILAR_PRECIOS: ['get_summary', 'search_offers', 'get_offer', 'get_price_history', 'get_competitor', 'search_products', 'compare_product_market', 'convert_amount'],
  INFORME_SEMANAL: ['get_summary', 'get_market_study', 'get_most_offered', 'get_trends', 'compare_product_market', 'search_offers', 'get_price_history', 'convert_amount'],
  REPARAR_CANALES: ['get_summary', 'list_channels', 'list_runs', 'get_run', 'get_recipe', 'list_active_plans', 'read_page', 'save_recipe_draft', 'test_recipe', 'propose_recipe_activation'],
};
const DRAFT_TOOLS = ['save_recipe_draft', 'test_recipe'];
const ownTool = (kind: AgentGoalKind, t: ToolDef) => TOOLS_BY_KIND[kind].includes(t.id) && (t.risk === 'read' || (t.risk === 'write' && (t.id.startsWith('propose_') || DRAFT_TOOLS.includes(t.id))));

const SKILLS_BY_KIND: Record<AgentGoalKind, readonly SkillName[]> = {
  CLIENT: [],
  VIGILAR_PRECIOS: ['analizar-competencia'],
  INFORME_SEMANAL: ['estudio-de-mercado'],
  REPARAR_CANALES: ['recoger-precios', 'crear-receta'],
};

export function autonomyTooling(kind: AgentGoalKind, policies: AutonomyPolicies): ToolingOverride {
  const allowedWrite = new Set(
    (Object.entries(ACTION_TOOLS) as [ActionType, readonly string[]][])
      .filter(([action]) => policies[action] === 'AUTONOMOUS')
      .flatMap(([, ids]) => ids),
  );
  const tools: ToolDef[] = TOOL_CATALOG.filter(
    (t) =>
      (t.risk === 'read' && READ_TOOLS.includes(t.id)) ||
      ownTool(kind, t) ||
      (t.risk === 'write' && allowedWrite.has(t.id)),
  );
  // Los programados trabajan con los datos de la empresa: sin web abierta.
  return { tools, web: kind === 'CLIENT', skills: SKILLS_BY_KIND[kind].filter((s) => ALL_SKILLS.includes(s)) };
}
