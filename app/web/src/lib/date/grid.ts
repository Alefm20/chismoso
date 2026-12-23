// Aritmética de calendario pura sobre la fecha civil (UTC internamente):
// no depende de la zona del proceso.
import { zonedDayKey, zonedToIso } from "./zoned"

export type DayKey = string // "YYYY-MM-DD"
export type CalendarView = "week" | "month" | "year"
export type GridDay = { key: DayKey; inMonth: boolean }
export type MonthGrid = { year: number; month: number; days: GridDay[] }

const z = (n: number, l = 2) => String(n).padStart(l, "0")

// Date.UTC trata los años 0..99 como 1900..1999: se fija el año completo aparte.
function utc(y: number, m: number, d: number): number {
  const dt = new Date(0)
  dt.setUTCFullYear(y, m, d)
  return dt.getTime()
}
const daysInMonth = (y: number, m: number) => new Date(utc(y, m, 0)).getUTCDate()

export function isDayKey(s: unknown): s is DayKey {
  if (typeof s !== "string") return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return false
  const [y, mo, d] = [+m[1], +m[2], +m[3]]
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo)
}

export function assertDayKey(key: string): void {
  if (!isDayKey(key)) throw new RangeError(`DayKey no válida: ${key}`)
}

function parse(key: DayKey): [number, number, number] {
  assertDayKey(key)
  return [+key.slice(0, 4), +key.slice(5, 7), +key.slice(8, 10)]
}
function build(y: number, m: number, d: number): DayKey {
  return `${z(y, 4)}-${z(m)}-${z(d)}`
}
function fromUtc(ms: number): DayKey {
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  if (Number.isNaN(ms) || y < 1 || y > 9999) throw new RangeError("Fecha fuera de 0001..9999")
  return build(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}
export function todayKey(tz: string, now: Date = new Date()): DayKey {
  return zonedDayKey(now, tz)
}

export function addDays(key: DayKey, n: number): DayKey {
  const [y, m, d] = parse(key)
  return fromUtc(utc(y, m - 1, d + n))
}

export function addPeriod(key: DayKey, view: CalendarView, n: number): DayKey {
  if (view === "week") return addDays(key, 7 * n)
  const [y, m, d] = parse(key)
  const total = view === "month" ? y * 12 + (m - 1) + n : (y + n) * 12 + (m - 1)
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  if (ny < 1 || ny > 9999) throw new RangeError("Fecha fuera de 0001..9999")
  return build(ny, nm, Math.min(d, daysInMonth(ny, nm)))
}

export function startOfWeek(key: DayKey): DayKey {
  const [y, m, d] = parse(key)
  const dow = new Date(utc(y, m - 1, d)).getUTCDay()
  return addDays(key, -((dow + 6) % 7))
}

export function weekDays(key: DayKey): DayKey[] {
  const start = startOfWeek(key)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

export function monthGrid(key: DayKey): MonthGrid["days"] {
  const [y, m] = parse(key)
  const first = build(y, m, 1)
  const start = startOfWeek(first)
  return Array.from({ length: 42 }, (_, i) => {
    const k = addDays(start, i)
    const [ky, km] = parse(k)
    return { key: k, inMonth: ky === y && km === m }
  })
}

export function yearGrid(year: number): MonthGrid[] {
  return Array.from({ length: 12 }, (_, i) => ({
    year,
    month: i + 1,
    days: monthGrid(build(year, i + 1, 1)),
  }))
}

export function compareDay(a: DayKey, b: DayKey): number {
  assertDayKey(a)
  assertDayKey(b)
  return a < b ? -1 : a > b ? 1 : 0
}
export function isSameDay(a: DayKey, b: DayKey): boolean {
  assertDayKey(a)
  assertDayKey(b)
  return a === b
}

// Primer instante del día civil `key` en `tz` (avanza si la medianoche no existe).
function startOfZonedDay(key: DayKey, tz: string): string {
  const first = zonedToIso(`${key}T00:00`, tz)
  if (!first) throw new RangeError(`Zona o día no válidos: ${tz} ${key}`)
  let ms = Date.parse(first)
  for (let i = 0; i < 104 && zonedDayKey(new Date(ms), tz) !== key; i++) ms += 15 * 60_000
  if (zonedDayKey(new Date(ms), tz) !== key) throw new RangeError(`Sin inicio de día para ${key} en ${tz}`)
  return new Date(ms).toISOString()
}

// [inicio, fin) del día civil en `tz`, en ISO UTC (23 h/25 h en cambios de hora).
export function zonedRangeForDay(key: DayKey, tz: string): [string, string] {
  assertDayKey(key)
  return [startOfZonedDay(key, tz), startOfZonedDay(addDays(key, 1), tz)]
}
