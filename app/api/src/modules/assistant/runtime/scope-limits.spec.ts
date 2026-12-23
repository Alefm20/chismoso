import { limitsForScope } from './scope-limits.js';

describe('limitsForScope', () => {
  it.each(['all', 'companies', 'search'] as const)('%s (con web) usa 40 turnos y 15 min por defecto', (scope) => {
    expect(limitsForScope(scope, {})).toEqual({ maxTurns: 40, timeoutMs: 900_000 });
  });

  it('el resto mantiene 12 turnos y 180 s', () => {
    expect(limitsForScope('profile', {})).toEqual({ maxTurns: 12, timeoutMs: 180_000 });
  });

  it('respeta las variables y el tope de 50 turnos', () => {
    const env = { ASSISTANT_MAX_TURNS_RESEARCH: '80', ASSISTANT_TIMEOUT_RESEARCH_MS: '60000', ASSISTANT_MAX_TURNS: '20', ASSISTANT_TIMEOUT_MS: '1000' };
    expect(limitsForScope('search', env)).toEqual({ maxTurns: 50, timeoutMs: 60_000 });
    expect(limitsForScope('profile', env)).toEqual({ maxTurns: 20, timeoutMs: 1000 });
  });

  it('valores no válidos caen al defecto', () => {
    expect(limitsForScope('all', { ASSISTANT_MAX_TURNS_RESEARCH: 'x', ASSISTANT_TIMEOUT_RESEARCH_MS: '-1' })).toEqual({ maxTurns: 40, timeoutMs: 900_000 });
  });
});
