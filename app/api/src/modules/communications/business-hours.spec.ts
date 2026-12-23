import { describe, expect, it } from 'vitest';
import { nextSendTime, RECIPIENT_DEFAULT_TIMEZONE } from './business-hours.js';

const iso = (d: Date) => d.toISOString();

describe('nextSendTime (L-V 09:00-18:00 en la zona del destinatario)', () => {
  it('por defecto la zona es Europe/Madrid', () => {
    expect(RECIPIENT_DEFAULT_TIMEZONE).toBe('Europe/Madrid');
  });

  it('dentro del horario laboral: la misma hora', () => {
    // martes 2026-12-01 10:30 Madrid (CET, UTC+1) = 09:30Z
    expect(iso(nextSendTime(new Date('2026-12-01T09:30:00Z')))).toBe('2026-12-01T09:30:00.000Z');
  });

  it('antes de las 09:00: ese día a las 09:00', () => {
    // martes 07:00 Madrid = 06:00Z -> 09:00 Madrid = 08:00Z
    expect(iso(nextSendTime(new Date('2026-12-01T06:00:00Z')))).toBe('2026-12-01T08:00:00.000Z');
  });

  it('desde las 18:00 en punto: el siguiente día laborable a las 09:00', () => {
    // martes 18:00 Madrid = 17:00Z -> miércoles 09:00 = 08:00Z
    expect(iso(nextSendTime(new Date('2026-12-01T17:00:00Z')))).toBe('2026-12-02T08:00:00.000Z');
  });

  it('las 09:00 en punto sí valen', () => {
    expect(iso(nextSendTime(new Date('2026-12-01T08:00:00Z')))).toBe('2026-12-01T08:00:00.000Z');
  });

  it('viernes tarde: el lunes a las 09:00', () => {
    // viernes 2026-12-04 19:00 Madrid = 18:00Z -> lunes 12-07 08:00Z
    expect(iso(nextSendTime(new Date('2026-12-04T18:00:00Z')))).toBe('2026-12-07T08:00:00.000Z');
  });

  it('sábado y domingo: el lunes a las 09:00', () => {
    expect(iso(nextSendTime(new Date('2026-12-05T11:00:00Z')))).toBe('2026-12-07T08:00:00.000Z');
    expect(iso(nextSendTime(new Date('2026-12-06T11:00:00Z')))).toBe('2026-12-07T08:00:00.000Z');
  });

  it('cambio de hora de verano (domingo 2027-03-28): el lunes 09:00 ya es CEST (07:00Z)', () => {
    // sábado 03-27 12:00 Madrid (CET) -> lunes 03-29 09:00 CEST = 07:00Z
    expect(iso(nextSendTime(new Date('2027-03-27T11:00:00Z')))).toBe('2027-03-29T07:00:00.000Z');
  });

  it('cambio de hora de otoño (domingo 2026-10-25): el lunes 09:00 vuelve a CET (08:00Z)', () => {
    expect(iso(nextSendTime(new Date('2026-10-24T10:00:00Z')))).toBe('2026-10-26T08:00:00.000Z');
  });

  it('Caracas (UTC-4) frente a Madrid: mismo instante, distinta ventana', () => {
    // martes 2026-12-01 20:00Z: en Madrid son las 21:00 (fuera) -> miércoles 08:00Z;
    // en Caracas son las 16:00 (dentro) -> sin cambios.
    const at = new Date('2026-12-01T20:00:00Z');
    expect(iso(nextSendTime(at))).toBe('2026-12-02T08:00:00.000Z');
    expect(iso(nextSendTime(at, 'America/Caracas'))).toBe('2026-12-01T20:00:00.000Z');
    // Caracas 07:00 (11:00Z) -> 09:00 Caracas = 13:00Z
    expect(iso(nextSendTime(new Date('2026-12-02T11:00:00Z'), 'America/Caracas'))).toBe('2026-12-02T13:00:00.000Z');
  });
});
