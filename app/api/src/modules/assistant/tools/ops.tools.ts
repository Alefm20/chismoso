import type { ToolDef } from './tool-def.js';

// Tools de resumen y avisos: solo leen.
export const OPS_TOOLS: readonly ToolDef[] = [
  { id: 'get_summary', risk: 'read', summary: 'da el resumen: lo pendiente, los cambios de precio de la competencia, los canales con problemas y la actividad', acceptance: false, permission: 'empresa.ver' },
  { id: 'list_notifications', risk: 'read', summary: 'lista los avisos de la persona, con cuántas veces se repitió cada uno; no los marca como leídos', acceptance: false, permission: 'avisos.ver' },
];
