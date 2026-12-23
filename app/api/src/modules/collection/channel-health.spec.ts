import { absenceCheck, dueNow, healthOf, median, nextReading } from './channel-health.js';

const read = (found: number, over = {}) => ({ found, withoutPrice: 0, stopReason: 'COMPLETED' as const, previous: [100, 100, 100], ...over });

describe('salud del canal', () => {
  it.each([
    ['0 productos', read(0), 'ROTO'],
    ['0 productos la primera vez', read(0, { previous: [] }), 'ROTO'],
    ['menos de la mitad de la mediana', read(49), 'ROTO'],
    ['justo la mitad', read(50), 'OK'],
    ['la primera lectura no tiene con qué compararse', read(3, { previous: [] }), 'OK'],
    ['más del 30 % sin precio', read(100, { withoutPrice: 31 }), 'DEGRADADO'],
    ['justo el 30 % sin precio', read(100, { withoutPrice: 30 }), 'OK'],
    ['ROTO manda sobre DEGRADADO', read(10, { withoutPrice: 10 }), 'ROTO'],
    ['el sitio bloquea aunque diera productos', read(100, { stopReason: 'BLOCKED' }), 'ROTO'],
    ['falla Maxun: no se sabe nada de la tienda', read(0, { stopReason: 'UNAVAILABLE' }), null],
  ])('%s', (_, input, health) => expect(healthOf(input)).toBe(health));

  it('mediana', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 100])).toBe(5);
    expect(median([1, 2, 3, 100])).toBe(2.5);
  });
});

describe('¿cuentan las ausencias?', () => {
  const ok = { ...read(100), complete: true, offSite: false };
  it.each([
    ['lectura completa', ok, null],
    ['lectura incompleta', { ...ok, complete: false }, 'INCOMPLETE'],
    ['productos que llevan a otro sitio', { ...ok, offSite: true }, 'OFF_SITE'],
    ['sin lectura anterior de esta receta', { ...ok, previous: [] }, 'NO_PREVIOUS'],
    ['faltan muchos de golpe', { ...ok, found: 79 }, 'FEWER_ITEMS'],
    ['faltan algunos', { ...ok, found: 80 }, null],
    ['catálogo pequeño que pierde tres', { ...ok, found: 5, previous: [8] }, null],
    ['catálogo pequeño que pierde más de la mitad', { ...ok, found: 1, previous: [4] }, 'FEWER_ITEMS'],
  ])('%s', (_, input, reason) => expect(absenceCheck(input)).toBe(reason));
});

describe('hora de lectura en Cuba', () => {
  // En diciembre Cuba va cinco horas por detrás de UTC; en julio, cuatro.
  it('toca desde su hora hasta el final del día', () => {
    expect(dueNow(6, new Date('2026-12-20T10:59:00Z'))).toBe(false);
    expect(dueNow(6, new Date('2026-12-20T11:00:00Z'))).toBe(true);
    expect(dueNow(6, new Date('2026-12-21T04:59:00Z'))).toBe(true);
    expect(dueNow(6, new Date('2026-12-21T05:00:00Z'))).toBe(false);
    expect(dueNow(0, new Date('2026-12-21T05:00:00Z'))).toBe(true);
  });
  it('próxima lectura', () => {
    const next = (hour: number, now: string, done = false) => nextReading(hour, new Date(now), done).toISOString();
    expect(next(6, '2026-12-20T10:00:00Z')).toBe('2026-12-20T11:00:00.000Z');
    expect(next(6, '2026-07-20T09:00:00Z')).toBe('2026-07-20T10:00:00.000Z');
    // Ya toca y aún no se hizo: ahora mismo.
    expect(next(6, '2026-12-20T15:00:00Z')).toBe('2026-12-20T15:00:00.000Z');
    expect(next(6, '2026-12-20T15:00:00Z', true)).toBe('2026-12-21T11:00:00.000Z');
  });
});
