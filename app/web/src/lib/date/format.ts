// Formateadores en español. La zona es obligatoria y explícita.
import { assertDayKey, type CalendarView, type DayKey } from "./grid"

const LOCALE = "es-ES"

function utcNoon(key: DayKey): Date {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12))
}
const fmtCache = new Map<string, Intl.DateTimeFormat>()
function fmt(opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = JSON.stringify(opts)
  let f = fmtCache.get(k)
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALE, opts)
    fmtCache.set(k, f)
  }
  return f
}
const validDate = (iso: string | Date): Date | null => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const monthShort = (key: DayKey) =>
  fmt({ timeZone: "UTC", month: "short" }).format(utcNoon(key)).replace(".", "")

export function formatDate(iso: string | Date, tz: string): string {
  const d = validDate(iso)
  if (!d) return ""
  return fmt({ timeZone: tz, day: "numeric", month: "short", year: "numeric" })
    .format(d)
    .replace(/\./g, "")
}

export function formatTime(iso: string | Date, tz: string): string {
  const d = validDate(iso)
  if (!d) return ""
  return fmt({ timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d)
}

export function formatZonedDateTime(iso: string | Date, tz: string): string {
  if (!validDate(iso)) return ""
  return `${formatDate(iso, tz)}, ${formatTime(iso, tz)}`
}

export function formatDayLabel(key: DayKey): string {
  assertDayKey(key)
  return fmt({
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(utcNoon(key))
}

export function formatPeriodLabel(view: CalendarView, key: DayKey): string {
  assertDayKey(key)
  const [y] = key.split("-").map(Number)
  if (view === "year") return String(y)
  if (view === "month") {
    return cap(fmt({ timeZone: "UTC", month: "long" }).format(utcNoon(key))) + ` ${y}`
  }
  const dow = (utcNoon(key).getUTCDay() + 6) % 7
  const start = new Date(utcNoon(key).getTime() - dow * 864e5)
  const end = new Date(start.getTime() + 6 * 864e5)
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const [sk, ek] = [iso(start), iso(end)]
  const [sy, sm, sd] = sk.split("-").map(Number)
  const [ey, em, ed] = ek.split("-").map(Number)
  if (sy !== ey) return `${sd} ${monthShort(sk)} ${sy} – ${ed} ${monthShort(ek)} ${ey}`
  if (sm !== em) return `${sd} ${monthShort(sk)} – ${ed} ${monthShort(ek)} ${ey}`
  return `${sd} – ${ed} ${monthShort(ek)} ${ey}`
}

export function weekdayShortNames(): string[] {
  // 2026-12-07 es lunes.
  return Array.from({ length: 7 }, (_, i) =>
    fmt({ timeZone: "UTC", weekday: "short" })
      .format(new Date(Date.UTC(2026, 11, 7 + i, 12)))
      .replace(".", ""),
  )
}
