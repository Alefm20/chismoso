import type { ToolDef } from './tool-def.js';

// Tools de agentes programados: una lee y otra propone (acción create_scheduled_agent).
export const AGENTS_TOOLS: readonly ToolDef[] = [
  { id: 'list_scheduled_agents', risk: 'read', summary: 'lista los agentes programados: horario, estado, motivo de la pausa, última ejecución y la siguiente', acceptance: false, permission: 'ia.usar' },
  { id: 'propose_scheduled_agent', risk: 'write', summary: 'propone crear un agente programado (lo confirma en una tarjeta quien puede configurar la IA; nada se crea antes)', acceptance: false, permission: 'ia.usar' },
];
