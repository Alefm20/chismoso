import { zonedInstant, zonedParts } from './zoned-day.js';

// DEC-093: los envíos salen dentro del horario laboral del destinatario.
// Sin dato de su zona, la de España.
export const RECIPIENT_DEFAULT_TIMEZONE = 'Europe/Madrid';
export const BUSINESS_START_HOUR = 9;
export const BUSINESS_END_HOUR = 18;

// Primer instante >= `earliest` que cae en L-V 09:00-18:00 (fin exclusivo) de
// `timeZone`. Solo Intl, sin dependencias; respeta los cambios de hora.
export function nextSendTime(earliest: Date, timeZone: string = RECIPIENT_DEFAULT_TIMEZONE): Date {
  const p = zonedParts(earliest, timeZone);
  const weekday = p.weekday >= 1 && p.weekday <= 5;
  const minutes = p.h * 60 + p.mi;
  if (weekday && minutes >= BUSINESS_START_HOUR * 60 && minutes < BUSINESS_END_HOUR * 60) return earliest;
  // Antes de abrir un día laborable: hoy a las 09:00. Si no, el siguiente día laborable.
  let dayOffset = weekday && minutes < BUSINESS_START_HOUR * 60 ? 0 : 1;
  for (;;) {
    const day = (p.weekday + dayOffset) % 7;
    if (day >= 1 && day <= 5) break;
    dayOffset += 1;
  }
  return zonedInstant(p.y, p.m, p.d + dayOffset, BUSINESS_START_HOUR, 0, timeZone);
}
