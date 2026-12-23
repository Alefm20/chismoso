import type { ReactNode } from "react"
import type { DayKey } from "@/lib/date"

export type CalendarView = "week" | "month" | "year"
export type CalendarTone = "primary" | "info" | "success" | "warning" | "neutral"
export type CalendarEventStatus = "active" | "muted" | "cancelled"

// Evento genérico: el kit no conoce el dominio. Se pinta solo en el día (de la
// zona) en que EMPIEZA; en Semana se recorta a medianoche y no continúa al día siguiente.
export type CalendarEvent = {
  id: string
  start: string // ISO
  end: string // ISO
  title: string
  subtitle?: string
  tone: CalendarTone
  status?: CalendarEventStatus
  icon?: ReactNode
}

// `onEmptySlot` se llama al pulsar/Intro en un hueco: celda sin eventos o zona libre
// de una celda con eventos (clic). Intro en celda con eventos entra a ellos.
export type EmptySlot = { day: DayKey; hour?: number }
export type EventVariant = "month" | "week"
