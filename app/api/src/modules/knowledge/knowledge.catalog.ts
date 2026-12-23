// Catálogo del Cerebro (DEC-064). Cerrado para que la proyección, el agente y
// la web hablen el mismo idioma; ampliarlo es añadir aquí, sin migración.

export const NODE_TYPES = [
  'Person',
  'Technology',
  'Skill',
  'Language',
  'Preference',
  'Exclusion',
  'Goal',
  'Learning',
  'Plan',
  'PlanOutcome',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const RELATIONS = [
  'HAS_SKILL',
  'USES_TECHNOLOGY',
  'SPEAKS',
  'PREFERS',
  'EXCLUDES',
  'PURSUES',
  'LEARNED_FROM',
  'RELATES_TO',
  'PRODUCED',
] as const;
export type Relation = (typeof RELATIONS)[number];

// Capa por tipo: qué sabemos / qué pasó / qué hemos aprendido.
export const LAYER_BY_TYPE: Record<NodeType, 'SEMANTIC' | 'EPISODIC' | 'STRATEGIC'> = {
  Person: 'SEMANTIC',
  Technology: 'SEMANTIC',
  Skill: 'SEMANTIC',
  Language: 'SEMANTIC',
  Preference: 'SEMANTIC',
  Exclusion: 'SEMANTIC',
  Goal: 'SEMANTIC',
  Learning: 'STRATEGIC',
  Plan: 'EPISODIC',
  PlanOutcome: 'STRATEGIC',
};

// Nodo raíz de la memoria, uno por empresa: la memoria se comparte entre sus personas.
export const PERSON_KEY = 'me';

// Clave estable para nodos de texto libre (preferencias, tecnologías…):
// minúsculas, sin acentos ni espacios repetidos.
export function normalizeKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}
