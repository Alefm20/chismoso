"use client"

import { useLayoutEffect, useMemo, useRef } from "react"
import { cn } from "cn"
import { formatDayLabel, toZonedParts, weekDays, weekdayShortNames, type DayKey } from "@/lib/date"
import { layoutWeekDay } from "./calendar-model"
import { EventChip, type RenderEvent } from "./event-chip"
import { countLabel, type CalendarLabels } from "./labels"
import type { CalendarEvent, EmptySlot } from "./types"

export const HOUR_HEIGHT = 48 // px por hora (constante)
const VISIBLE_FROM = 7
const VISIBLE_HOURS = 14 // 07:00–21:00
const px = (minutes: number) => (minutes / 60) * HOUR_HEIGHT

export function CalendarWeek({
  date,
  today,
  now,
  timeZone,
  eventsByDay,
  selectedId,
  focusHour,
  renderEvent,
  labels,
  getEventLabel,
  onSelect,
  onEmptySlot,
  onKeyDown,
}: {
  date: DayKey
  today: DayKey
  now: Date
  timeZone: string
  eventsByDay: Map<DayKey, CalendarEvent[]>
  selectedId?: string | null
  focusHour: number
  renderEvent?: RenderEvent
  labels: CalendarLabels
  getEventLabel?: (event: CalendarEvent) => string
  onSelect: (event: CalendarEvent) => void
  onEmptySlot?: (slot: EmptySlot) => void
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>
}) {
  const days = useMemo(() => weekDays(date), [date])
  const layouts = useMemo(
    () => new Map(days.map((k) => [k, layoutWeekDay(eventsByDay.get(k) ?? [], timeZone)])),
    [days, eventsByDay, timeZone],
  )
  const names = weekdayShortNames()
  const scrollRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = VISIBLE_FROM * HOUR_HEIGHT
  }, [])
  // El roving por hora mantiene la franja enfocada a la vista.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || el.clientHeight === 0) return
    const top = focusHour * HOUR_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + HOUR_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + HOUR_HEIGHT - el.clientHeight
  }, [focusHour])
  const nowParts = toZonedParts(now, timeZone)
  const nowTop = px(nowParts.hour * 60 + nowParts.minute)

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex border-b bg-muted/50" aria-hidden>
        <div className="w-12 shrink-0" />
        <div className="grid flex-1 grid-cols-7">
          {days.map((key, i) => (
            <div key={key} className="px-1 py-1.5 text-center text-xs font-medium capitalize text-muted-foreground">
              {names[i]}{" "}
              <span
                className={cn(
                  "inline-flex size-5 items-center justify-center rounded-full",
                  key === today && "bg-primary text-primary-foreground",
                )}
              >
                {Number(key.slice(8))}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div ref={scrollRef} className="overflow-y-auto" style={{ height: VISIBLE_HOURS * HOUR_HEIGHT }} data-testid="week-scroll">
        <div className="relative flex" style={{ height: 24 * HOUR_HEIGHT }}>
          <div className="w-12 shrink-0" aria-hidden>
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="pr-1 text-right text-[11px] text-muted-foreground" style={{ height: HOUR_HEIGHT }}>
                {h > 0 && `${String(h).padStart(2, "0")}:00`}
              </div>
            ))}
          </div>
          <div role="grid" aria-label={labels.gridWeek} onKeyDown={onKeyDown} className="grid flex-1 grid-cols-7">
            <div role="row" className="contents">
              {days.map((key) => {
                const evs = eventsByDay.get(key) ?? []
                const positioned = layouts.get(key) ?? []
                const focused = key === date
                return (
                  <div
                    key={key}
                    role="gridcell"
                    data-day={key}
                    aria-label={`${formatDayLabel(key)}${focused ? `, ${String(focusHour).padStart(2, "0")}:00` : ""}${countLabel(evs.length, labels)}`}
                    aria-selected={focused}
                    aria-current={key === today ? "date" : undefined}
                    tabIndex={focused ? 0 : -1}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect()
                      const hour = Math.min(23, Math.max(0, Math.floor((e.clientY - rect.top) / HOUR_HEIGHT)))
                      onEmptySlot?.({ day: key, hour })
                    }}
                    className="group relative cursor-pointer border-l outline-none"
                    style={{
                      backgroundImage: "linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
                      backgroundSize: `100% ${HOUR_HEIGHT}px`,
                    }}
                  >
                    {focused && (
                      <div
                        data-testid="slot-focus"
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 hidden bg-primary/10 ring-2 ring-inset ring-ring group-focus-visible:block"
                        style={{ top: focusHour * HOUR_HEIGHT, height: HOUR_HEIGHT }}
                      />
                    )}
                    {positioned.map((p) => (
                      <EventChip
                        key={p.event.id}
                        event={p.event}
                        variant="week"
                        selected={p.event.id === selectedId}
                        timeZone={timeZone}
                        renderEvent={renderEvent}
                        labels={labels}
                        getEventLabel={getEventLabel}
                        navHour={Math.floor(p.top / 60)}
                        onSelect={onSelect}
                        className="absolute"
                        style={{
                          top: px(p.top),
                          height: px(p.height) - 2,
                          left: `calc(${(p.col / p.cols) * 100}% + 1px)`,
                          width: `calc(${100 / p.cols}% - 2px)`,
                        }}
                      />
                    ))}
                    {key === today && (
                      <div
                        data-testid="now-line"
                        aria-hidden
                        className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-destructive"
                        style={{ top: nowTop }}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
