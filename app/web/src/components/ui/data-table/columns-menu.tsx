"use client"

import { Settings2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import type { TableDensity } from "./use-table-preferences"

export type ColumnsMenuItem = { id: string; label: string; fixed?: boolean }

export function ColumnsMenu({
  columns,
  visibility,
  density,
  onToggle,
  onDensityChange,
  onReset,
}: {
  columns: ColumnsMenuItem[]
  visibility: Record<string, boolean>
  density: TableDensity
  onToggle: (columnId: string) => void
  onDensityChange: (density: TableDensity) => void
  onReset: () => void
}) {
  const hidden = columns.filter((c) => visibility[c.id] === false).length

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline" size="sm" className="gap-1.5">
            <Settings2 className="size-4" />
            Columnas
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between gap-4">
            Mostrar columnas
            {hidden > 0 && (
              <span className="text-xs font-normal text-muted-foreground">
                {hidden === 1 ? "1 oculta" : `${hidden} ocultas`}
              </span>
            )}
          </DropdownMenuLabel>
          {columns.map((column) => (
            <DropdownMenuCheckboxItem
              key={column.id}
              checked={column.fixed ? true : visibility[column.id] !== false}
              disabled={column.fixed}
              onCheckedChange={() => onToggle(column.id)}
            >
              {column.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Densidad</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={density}
            onValueChange={(value) => onDensityChange(value as TableDensity)}
          >
            <DropdownMenuRadioItem value="comfortable">Cómoda</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="compact">Compacta</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onReset}>Restablecer columnas</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
