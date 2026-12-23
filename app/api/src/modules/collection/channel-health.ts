// Reglas puras de la lectura diaria: salud del canal, cuándo cuentan las ausencias
// (RULE-021) y a qué hora toca. Sin base de datos ni reloj propio.
import { DEFAULT_TZ, fromDay, toDay, todayIn } from '../fx/exchange-rate.service.js';
import type { RecipeReading } from './run-result.schema.js';

export type Health = 'OK' | 'DEGRADADO' | 'ROTO';
export type StopReason = RecipeReading['stats']['stopReason'];

/** Lecturas correctas con las que se compara. */
export const BASELINE_RUNS = 7;
/** Lecturas correctas, en días distintos, sin ver una oferta antes de darla por no disponible. */
export const ABSENT_DAYS_LIMIT = 3;
const MAX_WITHOUT_PRICE = 0.3;
// Perder más de esto de golpe parece una lectura cortada, no productos retirados.
const MAX_LOSS_RATIO = 0.2;
const SMALL_LOSS = 3;

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

type Counted = {
  found: number;
  /** Productos de las últimas lecturas correctas con esta misma receta. */
  previous: readonly number[];
};

/** Null: el fallo es de nuestro lector con navegador y no dice nada de la tienda. */
export function healthOf(run: Counted & { withoutPrice: number; stopReason: StopReason }): Health | null {
  if (run.stopReason === 'UNAVAILABLE') return null;
  const usual = median(run.previous);
  if (run.found === 0 || run.stopReason === 'BLOCKED' || (usual !== null && run.found < usual / 2)) return 'ROTO';
  return run.withoutPrice > run.found * MAX_WITHOUT_PRICE ? 'DEGRADADO' : 'OK';
}

export type AbsenceSkip = 'INCOMPLETE' | 'OFF_SITE' | 'NO_PREVIOUS' | 'FEWER_ITEMS';

/** Por qué no se puede sacar ninguna conclusión de lo que falta; null si se puede. */
export function absenceCheck(run: Counted & { complete: boolean; offSite: boolean }): AbsenceSkip | null {
  if (!run.complete) return 'INCOMPLETE';
  if (run.offSite) return 'OFF_SITE';
  const usual = median(run.previous);
  if (usual === null) return 'NO_PREVIOUS';
  if (run.found < usual / 2 || usual - run.found > Math.max(SMALL_LOSS, usual * MAX_LOSS_RATIO)) return 'FEWER_ITEMS';
  return null;
}

/** Hora de Cuba, de 0 a 23. */
export const hourOf = (now: Date) => Number(new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));

/** Pasada su hora toca durante todo el día, por si el trabajador estaba parado. */
export const dueNow = (hour: number, now: Date): boolean => hourOf(now) >= hour;

/** `done`: la de hoy ya está hecha o en marcha. */
export function nextReading(hour: number, now: Date, done: boolean): Date {
  if (!done && dueNow(hour, now)) return now;
  const today = toDay(todayIn(DEFAULT_TZ, now));
  const day = fromDay(done ? new Date(today.getTime() + 86_400_000) : today);
  const at = (offset: number) => new Date(toDay(day).getTime() + (hour + offset) * 3_600_000);
  // Cuba va cuatro o cinco horas por detrás de UTC según la época.
  return hourOf(at(4)) === hour ? at(4) : at(5);
}
