// Fechas con zona IANA explícita. Nunca depende de la zona del proceso.

export function isIanaZone(tz: string): boolean {
  if (!tz.trim()) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()
function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
    partsFormatters.set(tz, f)
  }
  return f
}

function zoneParts(ms: number, tz: string) {
  const parts = partsFormatter(tz).formatToParts(new Date(ms))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return { y: get("year"), mo: get("month"), d: get("day"), h: get("hour"), mi: get("minute") }
}

// Hora de pared "YYYY-MM-DDTHH:mm" en `tz` -> ISO UTC. null si no es válida.
// Hora inexistente (salto de primavera) o duplicada (otoño): resuelve al mismo
// instante en ambos casos (p. ej. Madrid 02:30 -> 01:30Z).
export function zonedToIso(local: string, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!m || !isIanaZone(tz)) return null
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  const offsetAt = (ms: number) => {
    const p = zoneParts(ms, tz)
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - ms
  }
  let ms = guess - offsetAt(guess)
  ms = guess - offsetAt(ms)
  const d = new Date(ms)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

// ISO -> "YYYY-MM-DDTHH:mm" (valor de <input type="datetime-local">) en `tz`.
export function isoToLocalInput(iso: string, tz: string): string {
  const ms = new Date(iso).getTime()
  if (Number.isNaN(ms) || !isIanaZone(tz)) return ""
  const p = zoneParts(ms, tz)
  const z = (n: number, l = 2) => String(n).padStart(l, "0")
  return `${z(p.y, 4)}-${z(p.mo)}-${z(p.d)}T${z(p.h)}:${z(p.mi)}`
}

export type ZonedParts = {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
  weekday: number // 1 = lunes .. 7 = domingo
}

export function toZonedParts(input: string | Date, tz: string): ZonedParts {
  const ms = input instanceof Date ? input.getTime() : new Date(input).getTime()
  const p = zoneParts(ms, tz)
  // El día de la semana de una fecha civil no depende de la zona: se calcula en UTC.
  const dow = new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()
  return { year: p.y, month: p.mo, day: p.d, hour: p.h, minute: p.mi, weekday: dow === 0 ? 7 : dow }
}

export function zonedDayKey(input: string | Date, tz: string): string {
  const p = toZonedParts(input, tz)
  const z = (n: number, l = 2) => String(n).padStart(l, "0")
  return `${z(p.year, 4)}-${z(p.month)}-${z(p.day)}`
}
