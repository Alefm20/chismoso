"use client"

import { cn } from "cn"
import { formatDayLabel, weekdayShortNames, type DayKey } from "@/lib/date"
import { monthGrid } from "@/lib/date"
import { EventChip, type RenderEvent } from "./event-chip"
import { countLabel, type CalendarLabels } from "./labels"
import type { CalendarEvent, EmptySlot } from "./types"

const MAX_EVENTS = 3

export function CalendarMonth({
  date,
  today,
  timeZone,
  eventsByDay,
  selectedId,
  renderEvent,
  labels,
  getEventLabel,
  onSelect,
  onEmptySlot,
  onShowMore,
  onKeyDown,
}: {
  date: DayKey
  today: DayKey
  timeZone: string
  eventsByDay: Map<DayKey, CalendarEvent[]>
  selectedId?: string | null
  renderEvent?: RenderEvent
  labels: CalendarLabels
  getEventLabel?: (event: CalendarEvent) => string
  onSelect: (event: CalendarEvent) => void
  onEmptySlot?: (slot: EmptySlot) => void
  onShowMore?: (day: DayKey) => void
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>
}) {
  const days = monthGrid(date)
  const names = weekdayShortNames()
  const rows = Array.from({ length: 6 }, (_, r) => days.slice(r * 7, r * 7 + 7))
  return (
    <div
      role="grid"
      aria-label={labels.gridMonth}
      onKeyDown={onKeyDown}
      className="overflow-hidden rounded-xl border bg-card"
    >
      <div role="row" className="grid grid-cols-7 border-b bg-muted/50">
        {names.map((n) => (
          <div key={n} role="columnheader" className="px-2 py-1.5 text-center text-xs font-medium capitalize text-muted-foreground">
            {n}
          </div>
        ))}
      </div>
      {rows.map((row, r) => (
        <div key={r} role="row" className="grid grid-cols-7">
          {row.map(({ key, inMonth }) => {
            const evs = eventsByDay.get(key) ?? []
            const shown = evs.slice(0, MAX_EVENTS)
            const more = evs.length - shown.length
            const isToday = key === today
            return (
              <div
                key={key}
                role="gridcell"
                data-day={key}
                aria-label={`${formatDayLabel(key)}${countLabel(evs.length, labels)}`}
                aria-selected={key === date}
                aria-current={isToday ? "date" : undefined}
                tabIndex={key === date ? 0 : -1}
                onClick={() => onEmptySlot?.({ day: key })}
                className={cn(
                  "flex min-h-24 cursor-pointer flex-col gap-1 border-b border-r p-1 outline-none transition-colors motion-reduce:transition-none last:border-r-0 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  !inMonth && "bg-muted/30 text-muted-foreground",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full text-xs font-medium",
                    isToday && "bg-primary text-primary-foreground",
                    !inMonth && !isToday && "opacity-60",
                  )}
                  data-today={isToday || undefined}
                >
                  {Number(key.slice(8))}
                </span>
                {shown.map((ev) => (
                  <EventChip
                    key={ev.id}
                    event={ev}
                    variant="month"
                    selected={ev.id === selectedId}
                    timeZone={timeZone}
                    renderEvent={renderEvent}
                    labels={labels}
                    getEventLabel={getEventLabel}
                    onSelect={onSelect}
                  />
                ))}
                {more > 0 && (
                  <button
                    type="button"
                    data-nav-item=""
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation()
                      onShowMore?.(key)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        onShowMore?.(key)
                      }
                    }}
                    className="rounded px-1 text-left text-xs font-medium text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {labels.moreLabel(more)}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
