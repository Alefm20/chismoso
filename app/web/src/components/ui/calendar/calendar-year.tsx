"use client"

import { cn } from "cn"
import { formatDayLabel, yearGrid, type DayKey } from "@/lib/date"
import { weekdayShortNames } from "@/lib/date"
import { countLabel, type CalendarLabels } from "./labels"
import type { CalendarEvent, CalendarView } from "./types"

const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
]

export function CalendarYear({
  date,
  today,
  eventsByDay,
  labels,
  onKeyDown,
  onNavigate,
}: {
  date: DayKey
  today: DayKey
  eventsByDay: Map<DayKey, CalendarEvent[]>
  labels: CalendarLabels
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>
  onNavigate: (to: { view: CalendarView; date: DayKey }) => void
}) {
  const year = Number(date.slice(0, 4))
  const names = weekdayShortNames()
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label={labels.gridYear} role="group" onKeyDown={onKeyDown}>
      {yearGrid(year).map((m) => {
        const first = `${String(year).padStart(4, "0")}-${String(m.month).padStart(2, "0")}-01`
        return (
          <section key={m.month} className="rounded-xl border bg-card p-3" aria-label={`${MONTHS[m.month - 1]} ${year}`}>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onNavigate({ view: "month", date: first })}
              className="mb-2 rounded px-1 text-sm font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {MONTHS[m.month - 1]}
            </button>
            <div className="grid grid-cols-7 text-center text-[11px] text-muted-foreground" aria-hidden>
              {names.map((n) => (
                <span key={n}>{n.charAt(0).toUpperCase()}</span>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {m.days.map(({ key, inMonth }) => {
                if (!inMonth) return <span key={key} />
                const n = eventsByDay.get(key)?.length ?? 0
                return (
                  <button
                    key={key}
                    type="button"
                    data-day={key}
                    tabIndex={key === date ? 0 : -1}
                    aria-current={key === today ? "date" : undefined}
                    data-has-events={n > 0 || undefined}
                    aria-label={`${formatDayLabel(key)}${countLabel(n, labels)}`}
                    onClick={() => onNavigate({ view: "month", date: key })}
                    className={cn(
                      "relative flex h-7 items-center justify-center rounded-md text-xs outline-none transition-colors motion-reduce:transition-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                      key === today && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
                    )}
                  >
                    {Number(key.slice(8))}
                    {n > 0 && (
                      <span
                        data-testid="year-dot"
                        aria-hidden
                        className={cn(
                          "absolute bottom-0.5 size-1 rounded-full",
                          key === today ? "bg-primary-foreground" : "bg-primary",
                        )}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}
