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
  // Mercado (S12-A). FACT, PREFERENCE y PLAN están reservados: hoy se guardan como
  // Learning, Preference y Plan, que ya tienen datos.
  'COMPANY_SELF',
  'COMPETITOR',
  'PRODUCT',
  'CATEGORY',
  'BRAND',
  'MARKET',
  'CHANNEL',
  'RECIPE',
  'PRICE_EVENT',
  'TREND',
  'REPORT',
  'DECISION',
  'FACT',
  'PREFERENCE',
  'CONVERSATION',
  'PLAN',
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
  'OFFERS',
  'EQUIVALENT_TO',
  'BELONGS_TO',
  'COMPETES_WITH',
  'SELLS',
  'READS_FROM',
  'CHANGED_PRICE',
  'SUPPORTS',
  'DERIVED_FROM',
  'MENTIONS',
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
  COMPANY_SELF: 'SEMANTIC',
  COMPETITOR: 'SEMANTIC',
  PRODUCT: 'SEMANTIC',
  CATEGORY: 'SEMANTIC',
  BRAND: 'SEMANTIC',
  MARKET: 'SEMANTIC',
  CHANNEL: 'SEMANTIC',
  RECIPE: 'SEMANTIC',
  PRICE_EVENT: 'EPISODIC',
  TREND: 'STRATEGIC',
  REPORT: 'STRATEGIC',
  DECISION: 'STRATEGIC',
  FACT: 'SEMANTIC',
  PREFERENCE: 'SEMANTIC',
  CONVERSATION: 'EPISODIC',
  PLAN: 'EPISODIC',
};

/** Tipos que son la raíz de la memoria: no se curan. */
export const ROOT_TYPES: readonly string[] = ['Person', 'COMPANY_SELF'];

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
