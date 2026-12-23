// Día natural en una zona IANA, solo con Intl (sin dependencias). DEC-093:
// el límite diario se cuenta en la zona de la persona, no en UTC.
function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

// Desfase (ms) de la zona respecto a UTC en ese instante.
function offsetMs(date: Date, timeZone: string): number {
  const p = localParts(date, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(date.getTime() / 1000) * 1000;
}

// Instante UTC de la hora local (y, m, d, h, mi); d puede desbordar.
export function zonedInstant(y: number, m: number, d: number, h: number, mi: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = guess - offsetMs(new Date(guess), timeZone);
  return new Date(guess - offsetMs(new Date(first), timeZone));
}

function localMidnight(y: number, m: number, d: number, timeZone: string): Date {
  return zonedInstant(y, m, d, 0, 0, timeZone);
}

// Fecha, hora y día de la semana (0 = domingo) locales de un instante.
export function zonedParts(date: Date, timeZone: string) {
  const p = localParts(date, timeZone);
  return { ...p, weekday: new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() };
}

export function zonedDayRange(now: Date, timeZone: string): { start: Date; end: Date } {
  const { y, m, d } = localParts(now, timeZone);
  return { start: localMidnight(y, m, d, timeZone), end: localMidnight(y, m, d + 1, timeZone) };
}
