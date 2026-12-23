"use client"

import { MoreHorizontal } from "lucide-react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import type { TableAlign } from "../table"

// Menú «⋯» de una cabecera. Va fuera del activador de arrastre (hermano del asa)
// y corta el pointerdown para que dnd-kit no inicie un arrastre ni la fila reciba el clic.
export function ColumnHeaderMenu({
  label,
  align,
  onAlignChange,
}: {
  label: string
  align: TableAlign
  onAlignChange: (align: TableAlign) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            data-no-row-click
            aria-label={`Opciones de la columna ${label}`}
            onPointerDown={(e) => e.stopPropagation()}
            className={cn(
              "shrink-0 opacity-0 transition-opacity [@media(hover:none)]:opacity-100",
              "group-hover/th:opacity-100 group-focus-within/th:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100",
            )}
          >
            <MoreHorizontal className="size-3.5" aria-hidden />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Alinear</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={align} onValueChange={(value) => onAlignChange(value as TableAlign)}>
            <DropdownMenuRadioItem value="start">Inicio</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="center">Centro</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="end">Fin</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
