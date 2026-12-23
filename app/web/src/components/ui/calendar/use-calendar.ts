"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from "react"
import {
  addPeriod,
  formatPeriodLabel,
  monthGrid,
  todayKey,
  weekDays,
  type DayKey,
} from "@/lib/date"
import { groupEventsByDay, nextFocusDay } from "./calendar-model"
import type { CalendarEvent, CalendarView } from "./types"

export type UseCalendarOptions = {
  events: CalendarEvent[]
  view: CalendarView
  date: DayKey
  timeZone: string
  now?: Date
  // Contenedor de las celdas, para devolver el foco tras navegar con teclado.
  containerRef: RefObject<HTMLElement | null>
  onDateChange: (date: DayKey) => void
  // Intro en una celda/franja sin elementos (en Semana, con la hora enfocada).
  onActivateDay?: (day: DayKey, hour?: number) => void
}

// "Ahora": inyectable para tests; si no, se refresca cada minuto.
export function useNow(injected?: Date): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (injected) return
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [injected])
  return injected ?? now
}

export function useCalendar(opts: UseCalendarOptions) {
  const { events, view, date, timeZone, containerRef, onDateChange, onActivateDay } = opts
  const now = useNow(opts.now)
  const today = todayKey(timeZone, now)
  const pendingFocusRef = useRef<DayKey | null>(null)
  const [focusHour, setFocusHour] = useState(9)

  const eventsByDay = useMemo(() => groupEventsByDay(events, timeZone), [events, timeZone])
  const days = useMemo(
    () => (view === "week" ? weekDays(date) : view === "month" ? monthGrid(date).map((d) => d.key) : []),
    [view, date],
  )
  const label = formatPeriodLabel(view, date)

  const periodHasEvents = useMemo(() => {
    if (view === "year") {
      const prefix = date.slice(0, 4)
      return [...eventsByDay.keys()].some((k) => k.startsWith(prefix))
    }
    return days.some((k) => eventsByDay.has(k))
  }, [view, date, days, eventsByDay])

  // Mes: día 1 del mes nuevo; Año: 1 de enero; Semana: ±7 días.
  const step = (n: number): DayKey => {
    const to = addPeriod(date, view, n)
    return view === "month" ? `${to.slice(0, 8)}01` : view === "year" ? `${to.slice(0, 5)}01-01` : to
  }
  const goPrev = () => {
    pendingFocusRef.current = null
    onDateChange(step(-1))
  }
  const goNext = () => {
    pendingFocusRef.current = null
    onDateChange(step(1))
  }
  const goToday = () => {
    pendingFocusRef.current = null
    onDateChange(today)
  }

  // Teclado en dos niveles. En Semana, Intro entra solo a los eventos que EMPIEZAN
  // en la hora enfocada; si no hay, crea en esa franja.
  // (WAI-ARIA grid). Nivel 1: celda (roving tabindex, una
  // sola parada de Tab). Nivel 2: elementos de la celda (`data-nav-item`).
  const onGridKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target as HTMLElement
    const item = target.closest<HTMLElement>("[data-nav-item]")
    if (item) {
      const cell = item.closest<HTMLElement>("[data-day]")
      if (!cell) return
      if (e.key === "Escape") {
        e.preventDefault()
        cell.focus()
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...cell.querySelectorAll<HTMLElement>("[data-nav-item]")]
        const next = items[items.indexOf(item) + (e.key === "ArrowDown" ? 1 : -1)]
        e.preventDefault()
        next?.focus()
      }
      return
    }
    const day = target.dataset.day
    if (!day) return
    if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault()
      const items = [...target.querySelectorAll<HTMLElement>("[data-nav-item]")].filter(
        (el) => view !== "week" || el.dataset.hour === String(focusHour),
      )
      if (items.length) items[0].focus()
      else if (e.key === "Enter") onActivateDay?.(day, view === "week" ? focusHour : undefined)
      return
    }
    if (view === "week" && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault()
      setFocusHour((h) => Math.min(23, Math.max(0, h + (e.key === "ArrowDown" ? 1 : -1))))
      return
    }
    // Desde el último día pedido aún pendiente (la URL puede llegar tarde).
    const next = nextFocusDay(pendingFocusRef.current ?? day, view, e.key, today)
    if (!next) return
    e.preventDefault()
    if (next === date) return
    // El foco solo se mueve si el padre acaba aceptando justo esta fecha (puede
    // llegar varios renders después); se vacía al navegar por la barra o al salir.
    pendingFocusRef.current = next
    onDateChange(next)
  }

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current
    if (pending === null || pending !== date) return
    pendingFocusRef.current = null
    containerRef.current?.querySelector<HTMLElement>(`[data-day="${date}"]`)?.focus()
  }, [date, view, containerRef])

  // Solo un foco que va a otro elemento (no la retirada del nodo) cancela la petición.
  const onGridBlur = (e: FocusEvent<HTMLElement>) => {
    const to = e.relatedTarget
    if (to instanceof Node && !containerRef.current?.contains(to)) pendingFocusRef.current = null
  }

  return {
    now,
    today,
    days,
    label,
    eventsByDay,
    periodHasEvents,
    goPrev,
    goNext,
    goToday,
    focusHour,
    onGridKeyDown,
    onGridBlur,
  }
}
