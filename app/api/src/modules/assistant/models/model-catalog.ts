// Modelos de Claude que el chat deja elegir. Se pasan a `claude --model` con
// su ID completo (un alias como `sonnet` podría apuntar a otro modelo sin avisar).
export interface ModelDef {
  id: string;
  label: string;
  tier: 'fast' | 'balanced' | 'deep';
  // Una línea para el selector: cuándo conviene.
  hint: string;
}

export const MODEL_CATALOG: readonly ModelDef[] = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', tier: 'fast', hint: 'Consultas y lecturas rápidas' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', tier: 'balanced', hint: 'Uso general (por defecto)' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', tier: 'deep', hint: 'Análisis largos y redacción cuidada' },
];

export const MODEL_IDS = MODEL_CATALOG.map((m) => m.id) as [string, ...string[]];

export const FALLBACK_MODEL_ID = 'claude-sonnet-5-5';

export function isModelId(id: unknown): id is string {
  return typeof id === 'string' && MODEL_CATALOG.some((m) => m.id === id);
}

/** Modelo efectivo: el elegido, si no el de configuración, si no Sonnet. */
export function resolveModel(chosen: string | null | undefined, configured?: string | null): string {
  if (isModelId(chosen)) return chosen;
  if (isModelId(configured)) return configured;
  return FALLBACK_MODEL_ID;
}
