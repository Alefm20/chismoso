import type { AttentionItem } from '../../summary/summary.service.js';
import type { ScopeKey } from './scope-keys.js';

// Sugerencias del chat vacío (tarjetas). `label` se ve en la tarjeta y
// `prompt` es lo que se envía al pulsarla (y lo que sale en la burbuja).
export interface AssistantSuggestion {
  label: string;
  prompt: string;
}

/** Lo que miran las reglas: un subconjunto de GET /summary. */
export interface SuggestionSignals {
  attention: readonly AttentionItem[];
}

export const MAX_SUGGESTIONS = 3;

// Ámbitos con reglas dinámicas; el resto usa sus sugerencias fijas.
const DYNAMIC_SCOPES: ReadonlySet<ScopeKey> = new Set(['all', 'summary']);

interface Rule {
  scopes: readonly ScopeKey[];
  pick: (s: SuggestionSignals) => AssistantSuggestion | null;
}

const count = (s: SuggestionSignals, key: string) => s.attention.find((a) => a.key === key)?.count ?? 0;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const same = (text: string): AssistantSuggestion => ({ label: text, prompt: text });

// En orden de prioridad: lo que bloquea o espera respuesta va primero.
const RULES: readonly Rule[] = [
  {
    scopes: ['all', 'summary'],
    pick: (s) => {
      const n = count(s, 'pending_plans');
      if (!n) return null;
      return {
        label: `${n} ${plural(n, 'plan espera', 'planes esperan')} tu aprobación`,
        prompt: `Tengo ${n} ${plural(n, 'plan esperando', 'planes esperando')} aprobación: ${plural(n, 'revisémoslo', 'revisémoslos')}.`,
      };
    },
  },
  {
    scopes: ['all', 'summary'],
    pick: (s) => (count(s, 'plans_attention') ? same('¿Qué planes necesitan mi atención?') : null),
  },
  {
    scopes: ['all', 'summary'],
    pick: (s) => (count(s, 'pending_proposals') ? same('¿Qué acciones esperan mi confirmación?') : null),
  },
  {
    scopes: ['all', 'summary'],
    pick: (s) => (count(s, 'failed_tasks') ? same('¿Por qué fallaron mis tareas?') : null),
  },
  {
    scopes: ['all'],
    pick: (s) => {
      const n = count(s, 'unread_notifications');
      if (!n) return null;
      return {
        label: `${n} ${plural(n, 'aviso sin leer', 'avisos sin leer')}`,
        prompt: `Tengo ${n} ${plural(n, 'aviso sin leer', 'avisos sin leer')}: ${plural(n, 'resúmemelo', 'resúmemelos')}.`,
      };
    },
  },
];

export function hasDynamicSuggestions(scope: ScopeKey): boolean {
  return DYNAMIC_SCOPES.has(scope);
}

/**
 * Hasta MAX_SUGGESTIONS tarjetas: primero las de las reglas del ámbito (por
 * prioridad) y, en los huecos, las fijas de su system-prompt.md.
 * Sin señales (null) o en un ámbito sin reglas, solo las fijas.
 */
export function buildSuggestions(
  scope: ScopeKey,
  signals: SuggestionSignals | null,
  fallback: readonly string[],
): AssistantSuggestion[] {
  const dynamic =
    signals && hasDynamicSuggestions(scope)
      ? RULES.filter((r) => r.scopes.includes(scope))
          .map((r) => r.pick(signals))
          .filter((x): x is AssistantSuggestion => x !== null)
      : [];
  const out = dynamic.slice(0, MAX_SUGGESTIONS);
  for (const text of fallback) {
    if (out.length >= MAX_SUGGESTIONS) break;
    if (!out.some((s) => s.prompt === text)) out.push(same(text));
  }
  return out;
}
