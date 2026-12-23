import { AGENTS_TOOLS } from './agents.tools.js';
import { CATALOG_TOOLS } from './catalog.tools.js';
import { COLLECTION_TOOLS } from './collection.tools.js';
import { FX_TOOLS } from './fx.tools.js';
import { GENERAL_TOOLS } from './general.tools.js';
import { IAM_TOOLS } from './iam.tools.js';
import { MARKET_TOOLS } from './market.tools.js';
import { OPS_TOOLS } from './ops.tools.js';
import { RECIPES_TOOLS } from './recipes.tools.js';
import { STORE_TOOLS } from './store.tools.js';
import { STUDY_TOOLS } from './study.tools.js';
import type { ToolDef } from './tool-def.js';

export type { ToolDef, ToolRisk } from './tool-def.js';

// Catálogo único de las tools MCP (plugin app/claude) que el asistente
// del dashboard puede usar: qué riesgo tienen, qué permiso piden y cuáles
// exigen aceptación explícita antes de ejecutarse. Cada dominio declara las
// suyas en <dominio>.tools.ts; aquí solo se unen. Qué tools ve cada pantalla lo
// declara su chat (chat/<pantalla>/system-prompt.md, `tools:`).
// El plugin implementa las tools; este catálogo decide cuáles se exponen
// (un test de contrato comprueba que las dos listas son la misma).
export const TOOL_CATALOG: readonly ToolDef[] = [
  ...GENERAL_TOOLS,
  ...CATALOG_TOOLS,
  ...FX_TOOLS,
  ...MARKET_TOOLS,
  ...COLLECTION_TOOLS,
  ...RECIPES_TOOLS,
  ...STORE_TOOLS,
  ...STUDY_TOOLS,
  ...IAM_TOOLS,
  ...OPS_TOOLS,
  ...AGENTS_TOOLS,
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
