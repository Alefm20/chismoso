import type { ToolingOverride } from '../../assistant/runtime/claude-args.js';
import type { SkillName } from '../../assistant/scopes/scope-skills.js';
import { toolDef, type ToolDef } from '../../assistant/tools/tool-catalog.js';

// Tipos de subagente: cada uno es un `claude -p` aislado con SOLO tools MCP de FindWork,
// web (WebSearch/WebFetch) y skills. Nunca Bash ni archivos, nunca tools `external`
// ni de envío (propose_*_send, prepare_outreach_email, preview_application_email).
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
    id: 'buscador-empleo',
    role: 'Encuentra y resume ofertas de empleo con las búsquedas ya configuradas.',
    description: 'Lee perfil y ofertas guardadas, lanza búsquedas del Centro y resume lo nuevo. Sin web: usa solo las fuentes de FindWork.',
    tools: ['get_profile', 'get_preferences', 'list_opportunities', 'list_search_definitions', 'trigger_search', 'knowledge_context'],
    web: false,
    skills: ['buscar-empleos'],
    maxTurns: 12,
  },
  {
    id: 'buscador-empleadores',
    role: 'Busca empresas que podrían contratar a la persona según su stack.',
    description: 'Busca empresas en mapa y web, evita duplicados con las guardadas y las guarda como objetivo.',
    tools: [
      'get_profile', 'search_companies', 'propose_companies', 'list_categories', 'run_osm_search',
      'start_web_search', 'finish_web_search', 'create_company_target', 'knowledge_context',
    ],
    web: true,
    skills: ['buscar-empleadores'],
    maxTurns: 20,
  },
  {
    id: 'clasificador-clientes',
    role: 'Clasifica negocios como posibles clientes para vender apps, webs o automatizaciones.',
    description: 'Prospecta por sector o zona, comprueba duplicados, guarda candidatos y anota evidencia y puntuación. No prepara ni envía correos.',
    tools: [
      'get_profile', 'search_companies', 'propose_companies', 'list_categories', 'run_osm_search',
      'start_web_search', 'finish_web_search', 'create_company_target', 'update_company_research',
    ],
    web: true,
    skills: ['prospectar-clientes'],
    maxTurns: 20,
  },
  {
    id: 'investigador-web',
    role: 'Investiga en fuentes públicas una empresa ya guardada y devuelve datos con fuente.',
    description: 'Solo web pública y su skill: sin tools de FindWork; devuelve JSON que valida el backend.',
    tools: [],
    web: true,
    skills: ['investigar-empresa'],
    maxTurns: 15,
  },
  {
    id: 'evaluador-empresa',
    role: 'Evalúa una empresa concreta como cliente o empleador y puntúa encaje y certeza.',
    description: 'Lee la empresa y el perfil, puede pedir enriquecimiento, y guarda puntuación y estado con criterios explícitos.',
    tools: [
      'get_profile', 'search_companies', 'enrich_company', 'update_company_research', 'update_company_target', 'knowledge_context',
    ],
    web: false,
    skills: ['evaluar-empresa'],
    maxTurns: 12,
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
