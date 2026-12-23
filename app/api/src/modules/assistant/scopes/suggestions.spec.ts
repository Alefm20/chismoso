import type { AttentionItem } from '../../summary/summary.service.js';
import { MAX_SUGGESTIONS, buildSuggestions, type SuggestionSignals } from './suggestions.js';

const FIXED = ['Fija A', 'Fija B', 'Fija C'];

function signals(pending: Partial<Record<string, number>> = {}): SuggestionSignals {
  const attention: AttentionItem[] = Object.entries(pending).map(([key, count]) => ({
    key,
    count: count ?? 0,
    severity: 'warning',
  }));
  return { attention };
}

describe('buildSuggestions', () => {
  it('sin señales pendientes devuelve las fijas', () => {
    expect(buildSuggestions('all', signals(), FIXED).map((s) => s.prompt)).toEqual(FIXED);
  });

  it('sin señales (null) devuelve las fijas', () => {
    expect(buildSuggestions('all', null, FIXED).map((s) => s.label)).toEqual(FIXED);
  });

  it('un ámbito sin reglas ignora las señales', () => {
    expect(buildSuggestions('settings', signals({ pending_plans: 4 }), FIXED).map((x) => x.prompt)).toEqual(FIXED);
  });

  it('pone primero lo más urgente y rellena con las fijas', () => {
    const out = buildSuggestions('all', signals({ pending_plans: 2 }), FIXED);
    expect(out).toHaveLength(MAX_SUGGESTIONS);
    expect(out[0]).toEqual({
      label: '2 planes esperan tu aprobación',
      prompt: 'Tengo 2 planes esperando aprobación: revisémoslos.',
    });
    expect(out.slice(1).map((s) => s.prompt)).toEqual(['Fija A', 'Fija B']);
  });

  it('respeta el orden de prioridad y el máximo', () => {
    const s = signals({ unread_notifications: 1, failed_tasks: 1, pending_proposals: 3, plans_attention: 1, pending_plans: 1 });
    expect(buildSuggestions('all', s, FIXED).map((x) => x.label)).toEqual([
      '1 plan espera tu aprobación',
      '¿Qué planes necesitan mi atención?',
      '¿Qué acciones esperan mi confirmación?',
    ]);
  });

  it('cada regla dispara con su señal', () => {
    const first = (key: string) => buildSuggestions('all', signals({ [key]: 1 }), [])[0]?.prompt;
    expect(first('plans_attention')).toBe('¿Qué planes necesitan mi atención?');
    expect(first('pending_proposals')).toBe('¿Qué acciones esperan mi confirmación?');
    expect(first('failed_tasks')).toBe('¿Por qué fallaron mis tareas?');
    expect(first('unread_notifications')).toBe('Tengo 1 aviso sin leer: resúmemelo.');
  });

  it('concuerda en singular', () => {
    const prompts = buildSuggestions('all', signals({ pending_plans: 1, unread_notifications: 1 }), []).map((s) => s.prompt);
    expect(prompts).toEqual(['Tengo 1 plan esperando aprobación: revisémoslo.', 'Tengo 1 aviso sin leer: resúmemelo.']);
  });

  it('Resumen no propone los avisos (ya los enseña la pantalla)', () => {
    expect(buildSuggestions('summary', signals({ unread_notifications: 2 }), FIXED).map((x) => x.prompt)).toEqual(FIXED);
  });

  it('no repite una fija que ya propone una regla', () => {
    const out = buildSuggestions('summary', signals({ failed_tasks: 1 }), [
      '¿Por qué fallaron mis tareas?',
      'Fija B',
    ]);
    expect(out.map((s) => s.prompt)).toEqual(['¿Por qué fallaron mis tareas?', 'Fija B']);
  });
});
