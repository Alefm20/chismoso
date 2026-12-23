import { TOOL_CATALOG, type ToolDef } from '../assistant/tools/tool-catalog.js';
import type { ToolingOverride } from '../assistant/runtime/claude-args.js';
import type { SkillName } from '../assistant/scopes/scope-skills.js';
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

const SKILLS_BY_KIND: Record<AgentGoalKind, readonly SkillName[]> = {
  CLIENT: [],
  // Sus skills las pone S14-B; hasta entonces la API no deja crear estos tipos.
  VIGILAR_PRECIOS: [],
  INFORME_SEMANAL: [],
  REPARAR_CANALES: [],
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
      (t.risk === 'write' && allowedWrite.has(t.id)),
  );
  return { tools, web: true, skills: SKILLS_BY_KIND[kind] };
}
