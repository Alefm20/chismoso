"use client"

import { useEffect, useRef, useState } from "react"
import { Radio } from "lucide-react"
import type { CompanyMapPoint } from "@/lib/api/company-types"
import { cn } from "cn"
import { relationshipLabel, statusLabel } from "../companies/query"
import { pointColor } from "./map-style"
import type { ColorBy } from "./query"

const ROW_HEIGHT = 68
const OVERSCAN = 6

// Lista con ventana: solo se montan las filas visibles (hasta miles de
// empresas). Flechas arriba/abajo recorren la lista; el mapa sigue a la
// selección.
export function MapResultsList({
  points,
  colorBy,
  selectedId,
  onSelect,
  onHover,
  emptyMessage,
}: {
  points: CompanyMapPoint[]
  colorBy: ColorBy
  selectedId: string | null
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  emptyMessage: string
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(400)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setHeight(el.clientHeight))
    observer.observe(el)
    setHeight(el.clientHeight)
    return () => observer.disconnect()
  }, [])

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN)
  const end = Math.min(points.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN)

  function scrollToIndex(index: number) {
    const el = scrollRef.current
    if (!el) return
    const top = index * ROW_HEIGHT
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    e.preventDefault()
    const current = points.findIndex((p) => p.id === selectedId)
    const next = Math.min(points.length - 1, Math.max(0, current + (e.key === "ArrowDown" ? 1 : -1)))
    if (points[next]) {
      onSelect(points[next].id)
      scrollToIndex(next)
    }
  }

  if (points.length === 0) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{emptyMessage}</p>
  }

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      role="listbox"
      tabIndex={0}
      aria-label="Empresas en el mapa"
      aria-activedescendant={selectedId ? `map-row-${selectedId}` : undefined}
      onKeyDown={onKeyDown}
      onMouseLeave={() => onHover(null)}
      className="h-full overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <div style={{ height: points.length * ROW_HEIGHT, position: "relative" }}>
        {points.slice(start, end).map((p, i) => {
          const index = start + i
          const selected = p.id === selectedId
          return (
            <div
              key={p.id}
              id={`map-row-${p.id}`}
              role="option"
              aria-selected={selected}
              onClick={() => onSelect(p.id)}
              onMouseEnter={() => onHover(p.id)}
              style={{ position: "absolute", top: index * ROW_HEIGHT, height: ROW_HEIGHT, left: 0, right: 0 }}
              className={cn(
                "flex cursor-pointer items-center gap-3 border-b border-border px-3 hover:bg-muted",
                selected && "bg-primary/10",
              )}
            >
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,.4)]"
                style={{ background: pointColor(p, colorBy) }}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[p.industry, p.city].filter(Boolean).join(" · ") || "Sin sector"}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {statusLabel[p.status]} · {relationshipLabel[p.relationship]}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-sm font-semibold tabular-nums" title="Encaje">
                  {p.score !== null ? Math.round(p.score) : "—"}
                </span>
                {p.signalsCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="Señales de contratación">
                    <Radio className="size-3" aria-hidden />
                    {p.signalsCount}
                    <span className="sr-only"> señales de contratación</span>
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
