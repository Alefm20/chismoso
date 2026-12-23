import type { AttentionItem } from '../../summary/summary.service.js';
import { MAX_SUGGESTIONS, buildSuggestions, type SuggestionSignals } from './suggestions.js';

const FIXED = ['Fija A', 'Fija B', 'Fija C'];

function signals(over: {
  attention?: Partial<Record<string, number>>;
  newOpportunities?: number;
  hasResume?: boolean;
  hasSources?: boolean;
} = {}): SuggestionSignals {
  const attention: AttentionItem[] = Object.entries(over.attention ?? {}).map(([key, count]) => ({
    key,
    count: count ?? 0,
    severity: 'warning',
  }));
  return {
    attention,
    kpis: { newOpportunities: { value: over.newOpportunities ?? 0 } },
    setup: { hasResume: over.hasResume ?? true, hasSources: over.hasSources ?? true },
  };
}

describe('buildSuggestions', () => {
  it('sin señales pendientes devuelve las fijas', () => {
    expect(buildSuggestions('all', signals(), FIXED).map((s) => s.prompt)).toEqual(FIXED);
  });

  it('sin señales (null) devuelve las fijas', () => {
    expect(buildSuggestions('all', null, FIXED).map((s) => s.label)).toEqual(FIXED);
  });

  it('un ámbito sin reglas ignora las señales', () => {
    const s = signals({ attention: { pending_drafts: 4 }, hasResume: false });
    expect(buildSuggestions('profile', s, FIXED).map((x) => x.prompt)).toEqual(FIXED);
  });

  it('pone primero lo más urgente y rellena con las fijas', () => {
    const out = buildSuggestions('all', signals({ attention: { pending_drafts: 2 } }), FIXED);
    expect(out).toHaveLength(MAX_SUGGESTIONS);
    expect(out[0]).toEqual({
      label: '2 borradores esperan tu aprobación',
      prompt: 'Tengo 2 borradores esperando aprobación: revisémoslos.',
    });
    expect(out.slice(1).map((s) => s.prompt)).toEqual(['Fija A', 'Fija B']);
  });

  it('respeta el orden de prioridad y el máximo', () => {
    const s = signals({
      attention: { unread_replies: 1, failed_tasks: 1, due_follow_ups: 3, pending_drafts: 1 },
      newOpportunities: 5,
      hasResume: false,
    });
    expect(buildSuggestions('all', s, FIXED).map((x) => x.label)).toEqual([
      '1 borrador espera tu aprobación',
      '¿Qué seguimientos me vencen hoy?',
      '1 respuesta sin leer',
    ]);
  });

  it('cada regla dispara con su señal', () => {
    const first = (s: SuggestionSignals, scope: 'all' | 'summary' = 'all') => buildSuggestions(scope, s, [])[0]?.prompt;
    expect(first(signals({ attention: { failing_sources: 1 } }))).toBe('¿Por qué fallaron mis tareas o fuentes?');
    expect(first(signals({ attention: { mail_disconnected: 1 } }))).toBe('Ayúdame a reconectar mi cuenta de correo');
    expect(first(signals({ newOpportunities: 1 }))).toBe('Tengo 1 oferta nueva esta semana: ¿cuáles encajan conmigo?');
    expect(first(signals({ hasResume: false }))).toBe('Ayúdame a subir y revisar mi CV');
    expect(first(signals({ hasSources: false }))).toBe('Ayúdame a configurar fuentes de ofertas');
  });

  it('concuerda en singular', () => {
    const prompts = buildSuggestions('all', signals({ attention: { pending_drafts: 1, unread_replies: 1 } }), []).map((s) => s.prompt);
    expect(prompts).toEqual([
      'Tengo 1 borrador esperando aprobación: revisémoslo.',
      'Tengo 1 respuesta sin leer: resúmemela.',
    ]);
  });

  it('Resumen no propone correo ni configuración', () => {
    const s = signals({ attention: { mail_disconnected: 1 }, hasResume: false, hasSources: false });
    expect(buildSuggestions('summary', s, FIXED).map((x) => x.prompt)).toEqual(FIXED);
  });

  it('no repite una fija que ya propone una regla', () => {
    const out = buildSuggestions('summary', signals({ attention: { due_follow_ups: 1 } }), [
      '¿Qué seguimientos me vencen hoy?',
      'Fija B',
    ]);
    expect(out.map((s) => s.prompt)).toEqual(['¿Qué seguimientos me vencen hoy?', 'Fija B']);
  });
});
