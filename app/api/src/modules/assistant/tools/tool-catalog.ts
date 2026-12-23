// Catálogo único de las tools MCP (plugin app/claude) que el asistente
// del dashboard puede usar: qué riesgo tienen y cuáles exigen aceptación
// explícita antes de ejecutarse. Qué tools ve cada pantalla lo declara su
// chat (chat/<pantalla>/system-prompt.md, `tools:`).
// El plugin implementa las tools; este catálogo decide cuáles se exponen
// (un test de contrato comprueba que todas existen en su manifiesto).

// read: consulta · write: crea o modifica datos reversibles ·
// destructive: borra · external: contacta o envía (nunca por el chat).
export type ToolRisk = 'read' | 'write' | 'destructive' | 'external';

export interface ToolDef {
  id: string;
  risk: ToolRisk;
  // Frase para el prompt del ámbito: qué hace, en una línea.
  summary: string;
  // true: antes de ejecutarla hay que proponer y recibir aceptación (DEC-044).
  acceptance: boolean;
}

export const TOOL_CATALOG: readonly ToolDef[] = [
  { id: 'system_health', risk: 'read', summary: 'comprueba que la API responde', acceptance: false },
  { id: 'knowledge_context', risk: 'read', summary: 'consulta la memoria de Chismoso (qué sabe de la persona)', acceptance: false },
  { id: 'knowledge_neighbors', risk: 'read', summary: 'recorre las relaciones de un nodo de la memoria', acceptance: false },
  { id: 'propose_knowledge', risk: 'write', summary: 'propone un dato para la memoria (queda pendiente hasta que la persona lo confirme)', acceptance: false },
  // Planes con subagentes (S4): solo crea un AgentPlan PROPOSED; nada empieza hasta que la persona lo aprueba en la tarjeta.
  { id: 'propose_plan', risk: 'write', summary: 'propone un plan de trabajo en segundo plano con subagentes (la persona lo aprueba en una tarjeta; nada empieza antes)', acceptance: false },
  // Seguimiento de planes: lecturas sobre GET /agent-plans; cancelar solo se propone (tarjeta que confirma la persona).
  { id: 'list_active_plans', risk: 'read', summary: 'lista los planes en marcha, los subagentes trabajando o en cola y los últimos terminados', acceptance: false },
  { id: 'get_plan_status', risk: 'read', summary: 'estado de un plan y de cada paso: informe, hallazgos, tokens y errores', acceptance: false },
  { id: 'get_plan_step_log', risk: 'read', summary: 'registro de acciones de un subagente: cada herramienta que usó, su resultado y duración', acceptance: false },
  { id: 'propose_cancel_plan', risk: 'write', summary: 'propone cancelar un plan en curso (la persona lo confirma en una tarjeta; nada se cancela antes)', acceptance: false },
];

const BY_ID = new Map(TOOL_CATALOG.map((t) => [t.id, t]));

export function toolDef(id: string): ToolDef | undefined {
  return BY_ID.get(id);
}

/** Nada de `external` en el chat, ni siquiera en `all` (RULE-001, RULE-011). */
export function assertNoExternal(tools: readonly ToolDef[]) {
  const bad = tools.filter((t) => t.risk === 'external').map((t) => t.id);
  if (bad.length) throw new Error(`tools externas no permitidas en el asistente: ${bad.join(', ')}`);
}
