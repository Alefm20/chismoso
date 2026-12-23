// Reglas que comparten el alta y la importación de tasas. Cada par se guarda en un
// solo sentido, porque la conversión prefiere siempre la tasa directa: una sola
// CUP→USD antigua taparía todas las USD→CUP posteriores.
import { DEFAULT_TZ, fromDay, toDay, todayIn } from './exchange-rate.service.js';

export type RuleError = [code: string, message: string];

/** El CUP siempre es el destino: 1/420 con 4 decimales ya se desvía un 0,8 %. */
export function cupOriginError(from: string, to: string): RuleError | null {
  if (from !== 'CUP') return null;
  return ['FX_CUP_ORIGIN', `El CUP no puede ser la moneda de origen: carga ${to}→CUP, cuántos CUP vale 1 ${to}`];
}

export function oppositeError(seriesKey: string, from: string, to: string): RuleError {
  return ['FX_OPPOSITE_DIRECTION', `La serie ${seriesKey} guarda este par como ${to}→${from}: carga la tasa en ese sentido, no ${from}→${to}`];
}

export const MIN_DAY = '2000-01-01';

/** Un año mal escrito dejaría una tasa que nadie ve o que tapa a las demás. `date` ya es un día real. */
export function dateRangeError(date: string, now = new Date()): RuleError | null {
  const max = toDay(todayIn(DEFAULT_TZ, now));
  max.setUTCDate(max.getUTCDate() + 1);
  if (date >= MIN_DAY && date <= fromDay(max)) return null;
  return ['FX_DATE_RANGE', `La fecha ${date} está fuera de rango: se admite desde ${MIN_DAY} hasta mañana (${fromDay(max)}, hora de Cuba)`];
}
