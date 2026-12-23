// Catálogo del Cerebro (DEC-064). Cerrado para que la proyección, el agente y
// la web hablen el mismo idioma; ampliarlo es añadir aquí, sin migración.

export const NODE_TYPES = [
  'Person',
  'Technology',
  'Skill',
  'Experience',
  'Education',
  'Language',
  'Project',
  'Achievement',
  'Link',
  'Preference',
  'Exclusion',
  'Goal',
  'Company',
  'Opportunity',
  'Application',
  'Search',
  'SearchRun',
  'Source',
  'Learning',
  'Plan',
  'PlanOutcome',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const RELATIONS = [
  'HAS_SKILL',
  'USES_TECHNOLOGY',
  'HAS_EXPERIENCE',
  'HAS_EDUCATION',
  'SPEAKS',
  'BUILT',
  'ACHIEVED',
  'HAS_LINK',
  'PREFERS',
  'EXCLUDES',
  'PURSUES',
  'TARGETS',
  'SEARCHED',
  'RAN',
  'USED_SOURCE',
  'FOUND',
  'APPLIED_TO',
  'AT_COMPANY',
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
  Experience: 'SEMANTIC',
  Education: 'SEMANTIC',
  Language: 'SEMANTIC',
  Project: 'SEMANTIC',
  Achievement: 'SEMANTIC',
  Link: 'SEMANTIC',
  Preference: 'SEMANTIC',
  Exclusion: 'SEMANTIC',
  Goal: 'SEMANTIC',
  Company: 'SEMANTIC',
  Opportunity: 'EPISODIC',
  Application: 'EPISODIC',
  Search: 'EPISODIC',
  SearchRun: 'EPISODIC',
  Source: 'SEMANTIC',
  Learning: 'STRATEGIC',
  Plan: 'EPISODIC',
  PlanOutcome: 'STRATEGIC',
};

// Nodo raíz único: la persona dueña de FindWork (sistema de un usuario).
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
