import type { ToolingOverride } from '../../assistant/runtime/claude-args.js';
import type { SkillName } from '../../assistant/scopes/scope-skills.js';
import { toolDef, type ToolDef } from '../../assistant/tools/tool-catalog.js';

// Tipos de subagente: cada uno es un `claude -p` aislado con SOLO tools MCP de Chismoso,
// web (WebSearch/WebFetch) y skills. Nunca Bash ni archivos, nunca tools `external`
// ni de envío.
export interface SubagentType {
  id: string;
  role: string;
  description: string;
  /** ids de TOOL_CATALOG */
  tools: string[];
  web: boolean;
  skills: SkillName[];
  maxTurns: number;
}

export const SUBAGENT_TYPES: readonly SubagentType[] = [
  {
    id: 'investigador-web',
    role: 'Investiga un tema en fuentes públicas y devuelve datos con su fuente.',
    description: 'Solo web pública: sin tools de Chismoso; devuelve un informe JSON que valida el backend.',
    tools: [],
    web: true,
    skills: [],
    maxTurns: 15,
  },
  {
    id: 'explorador-sitio',
    role: 'Explora una tienda pública, escribe la receta que lee sus precios y la prueba. No la activa.',
    description: 'Lee páginas con read_page y guarda y prueba borradores de receta. Sin web libre, sin datos de la empresa y sin poder activar nada.',
    tools: ['read_page', 'save_recipe_draft', 'test_recipe'],
    web: false,
    skills: ['crear-receta'],
    maxTurns: 25,
  },
];

export function subagentType(id: string): SubagentType | undefined {
  return SUBAGENT_TYPES.find((t) => t.id === id);
}

export function subagentTooling(type: SubagentType): ToolingOverride {
  const tools = type.tools.map((id) => {
    const def = toolDef(id);
    if (!def) throw new Error(`tool desconocida en el subagente ${type.id}: ${id}`);
    return def;
  });
  return { tools: tools satisfies ToolDef[], web: type.web, skills: type.skills };
}
