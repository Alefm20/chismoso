import { describe, expect, it } from 'vitest';
import { computeDraftHash } from '../drafts/draft-hash.js';
import { hasUnsubscribeLine, stripUnsubscribeLine, withUnsubscribeLine } from './unsubscribe-line.js';

const LINE = 'Si no deseas recibir más correos míos, responde BAJA.';

describe('línea de baja (AC8)', () => {
  it('se añade al final, separada por una línea en blanco', () => {
    expect(withUnsubscribeLine('Hola,\nme interesa el puesto.\n', LINE)).toBe(`Hola,\nme interesa el puesto.\n\n${LINE}`);
  });

  it('no se duplica si ya está', () => {
    const once = withUnsubscribeLine('Hola', LINE);
    expect(withUnsubscribeLine(once, LINE)).toBe(once);
    expect(hasUnsubscribeLine(once, LINE)).toBe(true);
    expect(hasUnsubscribeLine('Hola', LINE)).toBe(false);
  });

  it('«ya está» significa que el cuerpo TERMINA con ella; en medio no cuenta', () => {
    expect(hasUnsubscribeLine(`${LINE}\n\nmás texto`, LINE)).toBe(false);
    expect(hasUnsubscribeLine(`Hola\n\n${LINE}\n`, LINE)).toBe(true);
  });

  it('stripUnsubscribeLine quita la línea final (para sustituirla por la actual) y nada más', () => {
    expect(stripUnsubscribeLine(`Hola\n\n${LINE}\n`, LINE)).toBe('Hola');
    expect(stripUnsubscribeLine('Hola', LINE)).toBe('Hola');
    expect(stripUnsubscribeLine(`${LINE} y más`, LINE)).toBe(`${LINE} y más`);
  });

  it('el hash del borrador incluye la línea (lo aprobado es lo que sale)', () => {
    const base = { recipientChannelId: 'ch', attachments: [] };
    const sin = computeDraftHash({ ...base, body: 'Hola' });
    const con = computeDraftHash({ ...base, body: withUnsubscribeLine('Hola', LINE) });
    expect(con).not.toBe(sin);
  });
});
