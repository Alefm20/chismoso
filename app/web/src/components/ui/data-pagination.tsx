"use client"

import { useId, type ReactNode } from "react"
import Link from "next/link"
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export interface DataPaginationProps {
  page: number
  pageSize: number
  total: number
  itemLabel?: string
  pageSizeOptions?: number[]
  onPageChange?: (page: number) => void
  hrefForPage?: (page: number) => string
  onPageSizeChange?: (pageSize: number) => void
  pending?: boolean
  className?: string
}

export function DataPagination({
  page: rawPage,
  pageSize: rawPageSize,
  total: rawTotal,
  itemLabel = "resultados",
  pageSizeOptions = [10, 25, 50, 100],
  onPageChange,
  hrefForPage,
  onPageSizeChange,
  pending = false,
  className,
}: DataPaginationProps) {
  const labelId = useId()
  const total = Math.max(0, Math.floor(rawTotal) || 0)
  const pageSize = Math.max(1, Math.floor(rawPageSize) || 1)
  const page = Math.max(1, Math.floor(rawPage) || 1)
  if (total === 0) return null

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const from = (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, total)

  function navButton(target: number, disabled: boolean, label: string, icon: ReactNode) {
    disabled = disabled || pending
    const href = !disabled && hrefForPage ? hrefForPage(target) : undefined
    return (
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={label}
        disabled={disabled}
        render={href ? <Link href={href} /> : undefined}
        nativeButton={!href}
        onClick={href || disabled ? undefined : () => onPageChange?.(target)}
      >
        {icon}
      </Button>
    )
  }

  const sizeOptions = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [...pageSizeOptions, pageSize].sort((a, b) => a - b)
  const atStart = page <= 1
  const atEnd = page >= totalPages

  return (
    <nav
      aria-label="Paginación"
      aria-busy={pending || undefined}
      className={cn("flex flex-wrap items-center justify-between gap-2 text-sm", className)}
    >
      <p className="text-muted-foreground">
        {from > total ? `Página ${page} sin resultados` : `${from}–${to} de ${total} ${itemLabel}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {onPageSizeChange && (
          <div className="flex items-center gap-2">
            <span id={labelId} className="text-muted-foreground">
              Filas por página
            </span>
            <Select
              value={String(pageSize)}
              disabled={pending}
              onValueChange={(value) => {
                const size = Number(value)
                if (Number.isFinite(size) && size > 0) onPageSizeChange(size)
              }}
            >
              <SelectTrigger size="sm" aria-labelledby={labelId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sizeOptions.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex items-center gap-1">
          {navButton(1, atStart, "Primera página", <ChevronsLeft aria-hidden />)}
          {navButton(page - 1, atStart, "Página anterior", <ChevronLeft aria-hidden />)}
          <span className="px-1 text-muted-foreground">
            Página {page} de {totalPages}
          </span>
          {navButton(page + 1, atEnd, "Página siguiente", <ChevronRight aria-hidden />)}
          {navButton(totalPages, atEnd, "Última página", <ChevronsRight aria-hidden />)}
        </div>
      </div>
    </nav>
  )
}
