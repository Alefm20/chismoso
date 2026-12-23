"use client"

import type { CSSProperties, ReactNode } from "react"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { flexRender, type Cell, type Header } from "@tanstack/react-table"
import { GripVertical } from "lucide-react"
import { cn } from "cn"

import { TableCell, TableHead, type TableAlign } from "../table"

function dragStyle(
  transform: ReturnType<typeof useSortable>["transform"],
  transition: string | undefined,
  isDragging: boolean,
  animate: boolean,
): CSSProperties {
  return {
    transform: CSS.Translate.toString(transform),
    transition: animate ? transition : undefined,
    opacity: isDragging ? 0.8 : undefined,
    position: "relative",
    zIndex: isDragging ? 1 : undefined,
  }
}

const justify: Record<TableAlign, string> = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
}

// th sortable: solo el botón con la etiqueta recibe los listeners; el resizer
// (children) queda fuera del área arrastrable.
export function SortableHeader<TData>({
  header,
  label,
  fixed,
  isResizing,
  align,
  menu,
  children,
}: {
  header: Header<TData, unknown>
  label: string
  fixed: boolean
  isResizing: boolean
  align: TableAlign
  /** Menú de la columna (⋯): hermano del activador de arrastre, fuera de su área. */
  menu?: ReactNode
  children?: ReactNode
}) {
  const id = header.column.id
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled: fixed })

  return (
    <TableHead
      ref={setNodeRef}
      data-column-id={id}
      colSpan={header.colSpan}
      style={{ ...dragStyle(transform, transition, isDragging, !isResizing), width: `var(--col-${id}-size)` }}
      align={align}
      className="group/th overflow-hidden"
    >
      <div className={cn("flex w-full min-w-0 items-center gap-0.5", justify[align])}>
        {fixed ? (
          <span className="truncate px-2">{flexRender(header.column.columnDef.header, header.getContext())}</span>
        ) : (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={`Reordenar columna ${label}`}
            aria-roledescription="columna reordenable"
            className={cn(
              "flex min-w-0 cursor-grab items-center gap-1 rounded-sm px-2 outline-none",
              "focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing",
            )}
          >
            <span className="truncate">{flexRender(header.column.columnDef.header, header.getContext())}</span>
            <GripVertical
              aria-hidden
              className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover/th:opacity-60"
            />
          </button>
        )}
        {menu}
      </div>
      {children}
    </TableHead>
  )
}

// Celda del cuerpo que sigue el transform de su columna mientras se arrastra.
export function DragAlongCell<TData>({
  cell,
  isResizing,
  align,
}: {
  cell: Cell<TData, unknown>
  isResizing: boolean
  align: TableAlign
}) {
  const { isDragging, setNodeRef, transform, transition } = useSortable({ id: cell.column.id })
  return (
    <TableCell
      ref={setNodeRef}
      style={dragStyle(transform, transition, isDragging, !isResizing)}
      align={align}
      className="truncate"
    >
      {flexRender(cell.column.columnDef.cell, cell.getContext())}
    </TableCell>
  )
}
