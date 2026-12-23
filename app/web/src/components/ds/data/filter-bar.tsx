"use client"
// Barra de filtros: búsqueda, selectores rápidos y un popover con más
// filtros; muestra los filtros activos y permite limpiarlos.

import { useId, type ReactNode } from "react"
import { SearchIcon, SlidersHorizontalIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

export type FilterOption = { value: string; label: string }
/**
 * `allLabel`: cómo se dice «sin filtrar» («Todas» para una serie); por defecto, «Todos».
 * `clears`: los filtros que se vacían al cambiar este, porque sus opciones dependen de él.
 */
export type SelectFilter = { id: string; label: string; allLabel?: string; options: FilterOption[]; clears?: readonly string[] }
export type FilterValues = { q: string } & Record<string, string>

const ALL = "__all__"

export function FilterBar({
  values,
  onChange,
  selects = [],
  more,
  moreCount = 0,
  searchLabel,
  onClear,
}: {
  values: FilterValues
  onChange: (values: FilterValues) => void
  selects?: SelectFilter[]
  /** Contenido del popover «Más filtros». */
  more?: ReactNode
  /** Filtros activos dentro del popover (para el contador). */
  moreCount?: number
  /** Nombre del buscador; sin él no se pinta. */
  searchLabel?: string
  /** Al pulsar «Limpiar filtros», para vaciar también los de `more`. */
  onClear?: () => void
}) {
  const baseId = useId()
  const active = selects.filter((s) => values[s.id])
  const hasAny = values.q !== "" || active.length > 0 || moreCount > 0
  return (
    <div role="search" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {searchLabel && (
          <InputGroup className="h-9 w-full sm:w-64">
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={searchLabel}
              placeholder={`${searchLabel}…`}
              value={values.q}
              onChange={(e) => onChange({ ...values, q: e.target.value })}
            />
          </InputGroup>
        )}
        {selects.map((s) => (
          <Select
            key={s.id}
            value={values[s.id] || ALL}
            items={[{ value: ALL, label: `${s.label}: ${(s.allLabel ?? "Todos").toLowerCase()}` }, ...s.options.map((o) => ({ value: o.value, label: `${s.label}: ${o.label}` }))]}
            onValueChange={(next) => onChange({ ...values, ...Object.fromEntries((s.clears ?? []).map((id) => [id, ""])), [s.id]: next === ALL || !next ? "" : (next as string) })}
          >
            <SelectTrigger aria-labelledby={`${baseId}-${s.id}`} className="h-9">
              <SelectValue id={`${baseId}-${s.id}`} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{s.allLabel ?? "Todos"}</SelectItem>
              {s.options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ))}
        {more && (
          <Popover>
            <PopoverTrigger render={<Button variant="outline" className="h-9" />}>
              <SlidersHorizontalIcon aria-hidden />
              Más filtros{moreCount > 0 ? ` (${moreCount})` : ""}
            </PopoverTrigger>
            <PopoverContent align="start" aria-label="Más filtros" className="w-80">
              {more}
            </PopoverContent>
          </Popover>
        )}
        {hasAny && (
          <Button
            variant="ghost"
            className="h-9"
            onClick={() => {
              onChange({ q: "", ...Object.fromEntries(selects.map((s) => [s.id, ""])) } as FilterValues)
              onClear?.()
            }}
          >
            <XIcon aria-hidden />
            Limpiar filtros
          </Button>
        )}
      </div>
    </div>
  )
}
