import { TOOL_CATALOG, type ToolDef } from '../assistant/tools/tool-catalog.js';
import type { ToolingOverride } from '../assistant/runtime/claude-args.js';
import type { SkillName } from '../assistant/scopes/scope-skills.js';
import type { AgentGoalKind } from '../../generated/prisma/client.js';
import type { ActionType, AutonomyPolicies } from '../../core/system-settings/system-settings.schemas.js';

// Tools de escritura que el agente autónomo puede usar, por tipo de acción.
// Solo se exponen si la política de esa acción es AUTONOMOUS en este momento.
export const ACTION_TOOLS: Partial<Record<ActionType, readonly string[]>> = {
  search: ['trigger_search', 'run_osm_search', 'start_web_search', 'finish_web_search'],
  enrich_company: ['enrich_company'],
  create_company_target: ['create_company_target', 'update_company_research'],
};

// Lectura útil para decidir (nada del CV ni de hechos: no hace falta aquí).
const READ_TOOLS = [
  'system_health',
  'get_profile',
  'get_preferences',
  'list_opportunities',
  'search_companies',
  'propose_companies',
  'list_categories',
  'list_search_definitions',
  'knowledge_context',
  'knowledge_neighbors',
];

const SKILLS_BY_KIND: Record<AgentGoalKind, readonly SkillName[]> = {
  JOBS: ['buscar-empleos'],
  EMPLOYER: ['buscar-empleadores', 'evaluar-empresa'],
  CLIENT: ['prospectar-clientes', 'evaluar-empresa'],
};

// `blocked`: acciones sin presupuesto hoy (p. ej. search): su tool no se expone.
export function autonomyTooling(
  kind: AgentGoalKind,
  policies: AutonomyPolicies,
  blocked: readonly ActionType[] = [],
): ToolingOverride {
  const allowedWrite = new Set(
    (Object.entries(ACTION_TOOLS) as [ActionType, readonly string[]][])
      .filter(([action]) => policies[action] === 'AUTONOMOUS' && !blocked.includes(action))
      .flatMap(([, ids]) => ids),
  );
  const tools: ToolDef[] = TOOL_CATALOG.filter(
    (t) =>
      (t.risk === 'read' && READ_TOOLS.includes(t.id)) ||
      (t.risk === 'write' && allowedWrite.has(t.id)),
  );
  // Las empresas se buscan en la web: hace falta WebSearch/WebFetch.
  return { tools, web: kind !== 'JOBS', skills: SKILLS_BY_KIND[kind] };
}
