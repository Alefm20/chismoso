"use client"

import type { Header } from "@tanstack/react-table"
import { cn } from "cn"

import { MAX_COLUMN_SIZE, MIN_COLUMN_SIZE } from "./use-table-preferences"

const KEYBOARD_STEP = 10

export function clampColumnSize(size: number) {
  return Math.min(MAX_COLUMN_SIZE, Math.max(MIN_COLUMN_SIZE, Math.round(size)))
}

// Handle del borde derecho del th. Va fuera del botón de reordenar, así que
// arrastrar aquí nunca inicia el drag de dnd-kit (stopPropagation por si acaso).
export function ColumnResizer<TData>({
  header,
  label,
  onResize,
}: {
  header: Header<TData, unknown>
  label: string
  /** Persiste un tamaño concreto (teclado). */
  onResize: (columnId: string, size: number) => void
}) {
  const column = header.column
  const handler = header.getResizeHandler()
  const size = column.getSize()

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Redimensionar columna ${label}`}
      // Tamaño base en px (80–600). En pantalla cada columna ocupa su parte
      // proporcional del ancho, así que 10 px de tamaño no son 10 px visibles.
      aria-valuenow={size}
      aria-valuemin={MIN_COLUMN_SIZE}
      aria-valuemax={MAX_COLUMN_SIZE}
      tabIndex={0}
      data-no-row-click
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        e.stopPropagation()
        handler(e)
      }}
      onTouchStart={(e) => {
        e.stopPropagation()
        handler(e)
      }}
      onDoubleClick={() => column.resetSize()}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
        e.preventDefault()
        e.stopPropagation()
        const delta = e.key === "ArrowRight" ? KEYBOARD_STEP : -KEYBOARD_STEP
        onResize(column.id, clampColumnSize(size + delta))
      }}
      className={cn(
        "absolute top-0 right-0 z-10 h-full w-2 cursor-col-resize touch-none select-none",
        "after:absolute after:inset-y-2 after:right-0 after:w-px after:bg-border",
        "hover:after:w-0.5 hover:after:bg-primary focus-visible:outline-none focus-visible:after:w-0.5 focus-visible:after:bg-ring",
        column.getIsResizing() && "after:w-0.5 after:bg-primary",
      )}
    />
  )
}
