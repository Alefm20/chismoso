"use client"

import * as React from "react"
import { cn } from "cn"

type TableProps = React.ComponentProps<"table"> & {
  /**
   * Cabecera fija (sticky top-0) al hacer scroll vertical. El contenedor pasa
   * a ser el scroll container (`overflow-auto`) con `max-h-[70vh]` por
   * defecto; ajusta el alto con `containerClassName` (p. ej. `max-h-96`).
   */
  stickyHeader?: boolean
  /** Densidad de celdas; "compact" reduce padding y altura. */
  density?: "comfortable" | "compact"
  /**
   * Filas clicables: cursor-pointer y foco visible. El consumidor debe poner
   * `tabIndex={0}` en cada fila y manejar Enter/Espacio (además del click).
   */
  interactive?: boolean
  /** Clases extra para el div contenedor (`data-slot="table-container"`). */
  containerClassName?: string
}

// Selectores de hijo directo: solo afectan a esta tabla, no a tablas anidadas.
const stickyClasses = [
  "data-[sticky=true]:[&>thead]:sticky",
  "data-[sticky=true]:[&>thead]:top-0",
  "data-[sticky=true]:[&>thead]:z-10",
  "data-[sticky=true]:[&>thead]:bg-background",
  "data-[sticky=true]:[&>thead>tr]:border-b-0",
  "data-[sticky=true]:[&>thead>tr>th]:shadow-[inset_0_-1px_0_var(--border)]",
]

const compactClasses = [
  "data-[density=compact]:[&>thead>tr>th]:h-8",
  "data-[density=compact]:[&>tbody>tr>td]:h-8",
  "data-[density=compact]:[&>tbody>tr>td]:py-1",
]

const interactiveClasses = [
  "data-[interactive=true]:[&>tbody>tr]:cursor-pointer",
  "data-[interactive=true]:[&>tbody>tr]:outline-none",
  "data-[interactive=true]:[&>tbody>tr:focus-visible]:bg-muted/50",
  "data-[interactive=true]:[&>tbody>tr:focus-visible]:ring-2",
  "data-[interactive=true]:[&>tbody>tr:focus-visible]:ring-ring/50",
  "data-[interactive=true]:[&>tbody>tr:focus-visible]:ring-inset",
]

function Table({
  className,
  containerClassName,
  stickyHeader = false,
  density = "comfortable",
  interactive = false,
  ...props
}: TableProps) {
  return (
    <div
      data-slot="table-container"
      className={cn(
        "relative w-full overflow-x-auto",
        stickyHeader && "max-h-[70vh] overflow-auto",
        containerClassName
      )}
    >
      <table
        data-slot="table"
        data-density={density}
        data-sticky={stickyHeader ? "true" : undefined}
        data-interactive={interactive ? "true" : undefined}
        className={cn(
          "w-full caption-bottom text-sm",
          stickyClasses,
          compactClasses,
          interactiveClasses,
          className
        )}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b [&_tr]:border-border", className)}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-border transition-colors hover:bg-muted/40",
        "has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className
      )}
      {...props}
    />
  )
}

type TableAlign = "start" | "center" | "end"

// Única fuente de clases de alineación para th y td: alinea el texto y, si el
// hijo es flex/bloque (botones, badges), su contenido.
const alignClasses: Record<TableAlign, string> = {
  start: "text-left *:justify-start",
  center: "text-center *:mx-auto *:justify-center",
  end: "text-right *:ml-auto *:justify-end",
}

function TableHead({
  className,
  align,
  ...props
}: Omit<React.ComponentProps<"th">, "align"> & { align?: TableAlign }) {
  return (
    <th
      data-slot="table-head"
      data-align={align}
      className={cn(
        "h-10 px-2 text-left align-middle whitespace-nowrap",
        "text-xs font-medium text-muted-foreground",
        "[&:has([role=checkbox])]:pr-0",
        align && alignClasses[align],
        className
      )}
      {...props}
    />
  )
}

function TableCell({
  className,
  align,
  ...props
}: Omit<React.ComponentProps<"td">, "align"> & { align?: TableAlign }) {
  return (
    <td
      data-slot="table-cell"
      data-align={align}
      className={cn(
        "h-11 p-2 align-middle whitespace-nowrap",
        "[&:has([role=checkbox])]:pr-0",
        align && alignClasses[align],
        className
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
  type TableAlign,
}
