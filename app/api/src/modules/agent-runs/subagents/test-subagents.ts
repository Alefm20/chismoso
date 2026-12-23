// Solo para tests: el catálogo real solo tiene investigador-web (sin tools). Importar
// este módulo registra subagentes de ejemplo con tools y skill para probar los planes.
import { TEST_SKILL } from '../../assistant/scopes/test-skills.js';
import { SUBAGENT_TYPES, type SubagentType } from './subagent-types.js';

const base = { web: false, maxTurns: 15, role: 'Rol de ejemplo.', description: 'Subagente de ejemplo.' };
const TEST_SUBAGENTS: SubagentType[] = [
  { ...base, id: 'ejemplo-lector', tools: ['knowledge_context', 'propose_knowledge', 'system_health'], skills: [TEST_SKILL] },
  { ...base, id: 'ejemplo-evaluador', tools: ['knowledge_neighbors', 'propose_knowledge'], skills: [] },
  { ...base, id: 'ejemplo-ajeno', tools: ['system_health'], skills: [] },
];

for (const t of TEST_SUBAGENTS) if (!SUBAGENT_TYPES.some((x) => x.id === t.id)) (SUBAGENT_TYPES as SubagentType[]).push(t);
