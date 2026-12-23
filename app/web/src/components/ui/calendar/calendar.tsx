"use client"

import { useRef, type ReactNode } from "react"
import type { DayKey } from "@/lib/date"
import { CalendarMonth } from "./calendar-month"
import { CalendarToolbar } from "./calendar-toolbar"
import { CalendarWeek } from "./calendar-week"
import { CalendarYear } from "./calendar-year"
import type { RenderEvent } from "./event-chip"
import { resolveLabels, type CalendarLabels } from "./labels"
import type { CalendarEvent, CalendarView, EmptySlot } from "./types"
import { useCalendar } from "./use-calendar"

export type CalendarProps = {
  events: CalendarEvent[]
  view: CalendarView
  date: DayKey
  timeZone: string
  selectedId?: string | null
  onViewChange: (view: CalendarView) => void
  onDateChange: (date: DayKey) => void
  onSelect: (event: CalendarEvent) => void
  onEmptySlot?: (slot: EmptySlot) => void
  // Contenido interno de cada evento (el botón lo pone el kit).
  renderEvent?: RenderEvent
  now?: Date
  // Textos propios del dominio (p. ej. «entrevista»); defaults genéricos.
  labels?: Partial<CalendarLabels>
  // Texto accesible de cada evento (por defecto título, hora, subtítulo y estado).
  getEventLabel?: (event: CalendarEvent) => string
  // Texto discreto si el periodo no tiene eventos; la cuadrícula siempre se ve.
  emptyHint?: ReactNode
}

export function Calendar(props: CalendarProps) {
  const { events, view, date, timeZone, selectedId, onViewChange, onDateChange, onSelect, onEmptySlot, renderEvent, emptyHint } = props
  const labels = resolveLabels(props.labels)
  const { getEventLabel } = props

  const containerRef = useRef<HTMLDivElement>(null)
  const cal = useCalendar({
    containerRef,
    events,
    view,
    date,
    timeZone,
    now: props.now,
    onDateChange,
    onActivateDay: (day, hour) => {
      if (view === "year") {
        onDateChange(day)
        onViewChange("month")
      } else onEmptySlot?.(hour === undefined ? { day } : { day, hour })
    },
  })

  return (
    <div className="flex flex-col gap-3" data-slot="calendar">
      <CalendarToolbar
        label={cal.label}
        view={view}
        onViewChange={onViewChange}
        onPrev={cal.goPrev}
        onNext={cal.goNext}
        onToday={cal.goToday}
      />
      {emptyHint && !cal.periodHasEvents && <p className="text-sm text-muted-foreground">{emptyHint}</p>}
      <div ref={containerRef} onBlur={cal.onGridBlur}>
        {view === "month" && (
          <CalendarMonth
            date={date}
            today={cal.today}
            timeZone={timeZone}
            eventsByDay={cal.eventsByDay}
            selectedId={selectedId}
            renderEvent={renderEvent}
            labels={labels}
            getEventLabel={getEventLabel}
            onSelect={onSelect}
            onEmptySlot={onEmptySlot}
            onShowMore={(day) => {
              onDateChange(day)
              onViewChange("week")
            }}
            onKeyDown={cal.onGridKeyDown}
          />
        )}
        {view === "week" && (
          <CalendarWeek
            date={date}
            today={cal.today}
            now={cal.now}
            focusHour={cal.focusHour}
            timeZone={timeZone}
            eventsByDay={cal.eventsByDay}
            selectedId={selectedId}
            renderEvent={renderEvent}
            labels={labels}
            getEventLabel={getEventLabel}
            onSelect={onSelect}
            onEmptySlot={onEmptySlot}
            onKeyDown={cal.onGridKeyDown}
          />
        )}
        {view === "year" && (
          <CalendarYear
            date={date}
            today={cal.today}
            eventsByDay={cal.eventsByDay}
            labels={labels}
            onKeyDown={cal.onGridKeyDown}
            onNavigate={(to) => {
              onDateChange(to.date)
              onViewChange(to.view)
            }}
          />
        )}
      </div>
    </div>
  )
}

