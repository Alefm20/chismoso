import { describe, expect, it } from 'vitest';
import { zonedDayRange } from './zoned-day.js';

describe('zonedDayRange', () => {
  it('día natural en America/Caracas (UTC-4): 23:30 locales del 28 son las 03:30Z del 29', () => {
    const r = zonedDayRange(new Date('2026-11-29T03:30:00Z'), 'America/Caracas');
    expect(r.start.toISOString()).toBe('2026-11-28T04:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-11-29T04:00:00.000Z');
  });

  it('justo tras la medianoche local ya es el día siguiente', () => {
    const r = zonedDayRange(new Date('2026-11-29T04:00:00Z'), 'America/Caracas');
    expect(r.start.toISOString()).toBe('2026-11-29T04:00:00.000Z');
  });

  it('respeta el horario de verano (Europe/Madrid): el día del cambio dura 25 h', () => {
    const r = zonedDayRange(new Date('2026-10-25T12:00:00Z'), 'Europe/Madrid');
    expect(r.start.toISOString()).toBe('2026-10-24T22:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });

  it('UTC es la identidad', () => {
    const r = zonedDayRange(new Date('2026-01-05T10:00:00Z'), 'UTC');
    expect(r.start.toISOString()).toBe('2026-01-05T00:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-01-06T00:00:00.000Z');
  });
});
