import { nameLocationKey } from './companies.service.js';

describe('nameLocationKey (RULE-013)', () => {
  it('ignora tildes, mayúsculas, puntuación y espacios', () => {
    expect(nameLocationKey('Café  Ñandú, S.L.', 'València')).toBe(nameLocationKey('cafe nandu s l', 'Valencia'));
  });

  it('no calcula clave sin ubicación', () => {
    expect(nameLocationKey('Café Ñandú', undefined)).toBeUndefined();
    expect(nameLocationKey('Café Ñandú', '  ')).toBeUndefined();
  });
});
