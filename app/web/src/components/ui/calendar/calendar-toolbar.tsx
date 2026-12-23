"use client"

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { CalendarView } from "./types"

const VIEWS: { value: CalendarView; label: string; period: string }[] = [
  { value: "week", label: "Semana", period: "semana" },
  { value: "month", label: "Mes", period: "mes" },
  { value: "year", label: "Año", period: "año" },
]

export function CalendarToolbar({
  label,
  view,
  onViewChange,
  onPrev,
  onNext,
  onToday,
}: {
  label: string
  view: CalendarView
  onViewChange: (view: CalendarView) => void
  onPrev: () => void
  onNext: () => void
  onToday: () => void
}) {
  const period = VIEWS.find((v) => v.value === view)!.period
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" data-slot="calendar-toolbar">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon-sm" onClick={onPrev} aria-label={`Anterior (${period})`}>
          <ChevronLeftIcon aria-hidden />
        </Button>
        <Button variant="outline" size="icon-sm" onClick={onNext} aria-label={`Siguiente (${period})`}>
          <ChevronRightIcon aria-hidden />
        </Button>
        <Button variant="outline" size="sm" onClick={onToday}>
          Hoy
        </Button>
        <h2 aria-live="polite" aria-atomic="true" className="ml-1 text-lg font-semibold">
          {label}
        </h2>
      </div>
      <Tabs value={view} onValueChange={(v) => onViewChange(v as CalendarView)} className="sm:ml-auto">
        <TabsList aria-label="Vista del calendario">
          {VIEWS.map((v) => (
            <TabsTrigger key={v.value} value={v.value}>
              {v.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}
