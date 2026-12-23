import type { ToolDef } from './tool-def.js';

// Tools que ya existen y no son de un dominio de mercado: estado, memoria y planes.
// Las de memoria y planes están en todas las pantallas.
export const GENERAL_TOOLS: readonly ToolDef[] = [
  { id: 'system_health', risk: 'read', summary: 'comprueba que la API responde', acceptance: false, permission: null },
  { id: 'knowledge_context', risk: 'read', summary: 'consulta la memoria de Chismoso (qué sabe de la persona)', acceptance: false, permission: 'cerebro.ver' },
  { id: 'knowledge_neighbors', risk: 'read', summary: 'recorre las relaciones de un nodo de la memoria', acceptance: false, permission: 'cerebro.ver' },
  { id: 'propose_knowledge', risk: 'write', summary: 'propone un dato para la memoria (queda pendiente hasta que la persona lo confirme)', acceptance: false, permission: 'ia.usar' },
  { id: 'propose_knowledge_update', risk: 'write', summary: 'propone corregir o archivar un dato anotado en la memoria (una persona lo confirma en una tarjeta)', acceptance: false, permission: 'cerebro.ver' },
  // Planes con subagentes (S4): solo crea un AgentPlan PROPOSED; nada empieza hasta que la persona lo aprueba en la tarjeta.
  { id: 'propose_plan', risk: 'write', summary: 'propone un plan de trabajo en segundo plano con subagentes (la persona lo aprueba en una tarjeta; nada empieza antes)', acceptance: false, permission: 'ia.usar' },
  // Seguimiento de planes: lecturas sobre GET /agent-plans; cancelar solo se propone (tarjeta que confirma la persona).
  { id: 'list_active_plans', risk: 'read', summary: 'lista los planes en marcha, los subagentes trabajando o en cola y los últimos terminados', acceptance: false, permission: 'ia.usar' },
  { id: 'get_plan_status', risk: 'read', summary: 'estado de un plan y de cada paso: informe, hallazgos, tokens y errores', acceptance: false, permission: 'ia.usar' },
  { id: 'get_plan_step_log', risk: 'read', summary: 'registro de acciones de un subagente: cada herramienta que usó, su resultado y duración', acceptance: false, permission: 'ia.usar' },
  { id: 'propose_cancel_plan', risk: 'write', summary: 'propone cancelar un plan en curso (la persona lo confirma en una tarjeta; nada se cancela antes)', acceptance: false, permission: 'ia.usar' },
];
