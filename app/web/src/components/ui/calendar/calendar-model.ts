// Lógica pura del calendario (sin React).
import {
  addDays,
  addPeriod,
  startOfWeek,
  toZonedParts,
  zonedDayKey,
  type DayKey,
} from "@/lib/date"
import type { CalendarEvent, CalendarView } from "./types"

export const MIN_VISUAL_MINUTES = 20
const DAY_MINUTES = 1440

const byStart = (a: CalendarEvent, b: CalendarEvent) =>
  Date.parse(a.start) - Date.parse(b.start) ||
  Date.parse(a.end) - Date.parse(b.end) ||
  a.id.localeCompare(b.id)

// Los eventos se asignan solo a su día de inicio (no se repiten en días siguientes).
// Agrupa por el día civil de `timeZone` en que EMPIEZA el evento. Ordenado.
export function groupEventsByDay(events: CalendarEvent[], timeZone: string): Map<DayKey, CalendarEvent[]> {
  const map = new Map<DayKey, CalendarEvent[]>()
  for (const ev of [...events].sort(byStart)) {
    if (Number.isNaN(Date.parse(ev.start))) continue
    const key = zonedDayKey(ev.start, timeZone)
    const list = map.get(key)
    if (list) list.push(ev)
    else map.set(key, [ev])
  }
  return map
}

export type PositionedEvent = {
  event: CalendarEvent
  top: number // minutos desde 00:00 en la zona
  height: number // minutos (mín. visual)
  col: number
  cols: number
}

// Posición vertical por minuto y columnas lado a lado para los solapes.
export function layoutWeekDay(events: CalendarEvent[], timeZone: string): PositionedEvent[] {
  const items = [...events].sort(byStart).map((event) => {
    const p = toZonedParts(event.start, timeZone)
    const top = p.hour * 60 + p.minute
    // Posición y alto en minutos de reloj local (la rejilla tiene 24 filas fijas):
    // en el día del cambio de hora no se descuadra. Se recorta a medianoche.
    const endMs = Date.parse(event.end)
    let dur = 0
    if (!Number.isNaN(endMs) && endMs > Date.parse(event.start)) {
      const pe = toZonedParts(event.end, timeZone)
      dur = zonedDayKey(event.end, timeZone) === zonedDayKey(event.start, timeZone)
        ? pe.hour * 60 + pe.minute - top
        : DAY_MINUTES - top
    }
    const height = Math.max(MIN_VISUAL_MINUTES, Math.min(dur, DAY_MINUTES - top))
    return { event, top, height, col: 0, cols: 1 }
  })
  let cluster: typeof items = []
  let colEnds: number[] = []
  let clusterEnd = -1
  const flush = () => {
    for (const it of cluster) it.cols = colEnds.length || 1
    cluster = []
    colEnds = []
  }
  for (const it of items) {
    if (it.top >= clusterEnd) {
      flush()
      clusterEnd = -1
    }
    let col = colEnds.findIndex((end) => end <= it.top)
    if (col === -1) col = colEnds.length
    colEnds[col] = it.top + it.height
    it.col = col
    cluster.push(it)
    clusterEnd = Math.max(clusterEnd, it.top + it.height)
  }
  flush()
  return items
}

// Siguiente día con foco según la tecla; null si la tecla no navega.
export function nextFocusDay(day: DayKey, view: CalendarView, key: string, today: DayKey): DayKey | null {
  switch (key) {
    case "ArrowLeft":
      return addDays(day, -1)
    case "ArrowRight":
      return addDays(day, 1)
    case "ArrowUp":
      return view === "week" ? null : addDays(day, -7) // en Semana cambia la hora
    case "ArrowDown":
      return view === "week" ? null : addDays(day, 7)
    case "PageUp":
      return addPeriod(day, view, -1)
    case "PageDown":
      return addPeriod(day, view, 1)
    case "Home":
      return startOfWeek(day)
    case "End":
      return addDays(startOfWeek(day), 6)
    case "t":
    case "T":
      return today
    default:
      return null
  }
}
