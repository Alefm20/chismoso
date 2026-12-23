"use client"

import type { CSSProperties, ReactNode } from "react"
import { cn } from "cn"
import { formatTime } from "@/lib/date"
import { statusClasses, toneClasses } from "./tones"
import type { CalendarLabels } from "./labels"
import type { CalendarEvent, EventVariant } from "./types"

export function defaultEventLabel(event: CalendarEvent, timeZone: string, labels: CalendarLabels): string {
  const state =
    event.status === "cancelled" ? labels.status.cancelled : event.status === "muted" ? labels.status.muted : ""
  return [event.title, formatTime(event.start, timeZone), event.subtitle, state].filter(Boolean).join(", ")
}

export type RenderEvent = (event: CalendarEvent, variant: EventVariant) => ReactNode

export function DefaultEventContent({
  event,
  variant,
  timeZone,
}: {
  event: CalendarEvent
  variant: EventVariant
  timeZone: string
}) {
  return (
    <span className={cn("flex min-w-0 gap-1", variant === "week" ? "flex-col" : "items-center")}>
      <span className="flex min-w-0 items-center gap-1">
        {event.icon && <span aria-hidden className="shrink-0 [&_svg]:size-3">{event.icon}</span>}
        <time dateTime={event.start} className="shrink-0 font-medium tabular-nums">
          {formatTime(event.start, timeZone)}
        </time>
        <span className="truncate">{event.title}</span>
      </span>
      {variant === "week" && event.subtitle && (
        <span className="truncate text-muted-foreground">{event.subtitle}</span>
      )}
    </span>
  )
}

export function EventChip({
  event,
  variant,
  selected,
  timeZone,
  renderEvent,
  labels,
  getEventLabel,
  navHour,
  onSelect,
  className,
  style,
}: {
  event: CalendarEvent
  variant: EventVariant
  selected: boolean
  timeZone: string
  renderEvent?: RenderEvent
  labels: CalendarLabels
  getEventLabel?: (event: CalendarEvent) => string
  navHour?: number
  onSelect: (event: CalendarEvent) => void
  className?: string
  style?: CSSProperties
}) {
  return (
    <button
      type="button"
      data-event-id={event.id}
      data-nav-item=""
      data-hour={navHour}
      tabIndex={-1}
      aria-pressed={selected}
      aria-label={getEventLabel ? getEventLabel(event) : defaultEventLabel(event, timeZone, labels)}
      onClick={(e) => {
        e.stopPropagation()
        onSelect(event)
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault()
          onSelect(event)
        }
      }}
      style={style}
      className={cn(
        "block w-full overflow-hidden rounded-md border-l-4 px-1.5 py-0.5 text-left text-xs text-foreground outline-none transition-colors motion-reduce:transition-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring dark:hover:brightness-125",
        toneClasses[event.tone].block,
        statusClasses(event.status),
        selected && "ring-2 ring-ring",
        className,
      )}
    >
      {renderEvent ? renderEvent(event, variant) : <DefaultEventContent event={event} variant={variant} timeZone={timeZone} />}
    </button>
  )
}
