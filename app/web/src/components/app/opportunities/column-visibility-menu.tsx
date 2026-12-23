"use client"

import { useEffect, useState } from "react"
import { Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { OPPORTUNITY_COLUMNS, OPPORTUNITY_COLUMN_STORAGE_KEY } from "./columns"

function defaultVisibility(): Record<string, boolean> {
  return Object.fromEntries(OPPORTUNITY_COLUMNS.map((c) => [c.id, c.defaultVisible]))
}

function readStoredVisibility(): Record<string, boolean> {
  const fallback = defaultVisibility()
  try {
    const raw = localStorage.getItem(OPPORTUNITY_COLUMN_STORAGE_KEY)
    if (!raw) return fallback
    const stored = JSON.parse(raw) as Record<string, boolean>
    return { ...fallback, ...stored }
  } catch {
    return fallback
  }
}

export function useColumnVisibility() {
  const [visibility, setVisibility] = useState<Record<string, boolean>>(defaultVisibility)

  useEffect(() => {
    setVisibility(readStoredVisibility())
  }, [])

  function toggle(columnId: string) {
    setVisibility((prev) => {
      const next = { ...prev, [columnId]: !prev[columnId] }
      try {
        localStorage.setItem(OPPORTUNITY_COLUMN_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // localStorage no disponible (modo privado, etc.); la preferencia no persiste.
      }
      return next
    })
  }

  return { visibility, toggle }
}

export function ColumnVisibilityMenu({
  visibility,
  onToggle,
}: {
  visibility: Record<string, boolean>
  onToggle: (columnId: string) => void
}) {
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
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Mostrar columnas</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {OPPORTUNITY_COLUMNS.map((column) => (
            <DropdownMenuCheckboxItem
              key={column.id}
              checked={visibility[column.id] ?? column.defaultVisible}
              onCheckedChange={() => onToggle(column.id)}
            >
              {column.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
