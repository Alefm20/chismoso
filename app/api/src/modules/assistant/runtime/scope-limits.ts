import type { ScopeKey } from '../scopes/scope-keys.js';
import { scopeDef } from '../scopes/scope-registry.js';

export interface ScopeLimits {
  maxTurns: number;
  timeoutMs: number;
}

const MAX_TURNS_CAP = 50;

// Los ámbitos de investigación (los que tienen web) necesitan más turnos y
// tiempo: buscan, leen fuentes y registran resultados. El resto, 12 / 180 s.
export function limitsForScope(scope: ScopeKey, env: Record<string, string | undefined>): ScopeLimits {
  const num = (key: string, def: number) => {
    const n = Number(env[key]);
    return Number.isFinite(n) && n > 0 ? n : def;
  };
  if (scopeDef(scope).web) {
    return {
      maxTurns: Math.min(num('ASSISTANT_MAX_TURNS_RESEARCH', 40), MAX_TURNS_CAP),
      timeoutMs: num('ASSISTANT_TIMEOUT_RESEARCH_MS', 900_000),
    };
  }
  return {
    maxTurns: Math.min(num('ASSISTANT_MAX_TURNS', 12), MAX_TURNS_CAP),
    timeoutMs: num('ASSISTANT_TIMEOUT_MS', 180_000),
  };
}
