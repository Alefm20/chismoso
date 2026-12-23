"use client"
// Campo para buscar y elegir un producto, o una marca y modelo, entre miles: busca en el
// servidor mientras se escribe. No conoce la API: la búsqueda se la da quien lo usa.
import { useEffect, useRef, useState } from "react"
import { CheckIcon, ChevronsUpDownIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { errorMessage } from "@/lib/api/api-errors"
import { cn } from "@/lib/utils"
import { describedBy, Field } from "./field"

export type ProductOption = {
  id: string
  name: string
  /** Lo que ayuda a distinguirlo: su SKU, su categoría… */
  detail?: string
}

const SEARCH_DELAY_MS = 300
type Found = { options: ProductOption[] } | { failure: string } | null

export function ProductPicker({
  id,
  label,
  value,
  onChange,
  search,
  placeholder = "Elige un producto",
  emptyMessage = "No hay nada que coincida.",
  clearLabel = "Quitar la selección",
  hint,
  error,
  disabled,
  className,
}: {
  id: string
  label: string
  /** Lo elegido, con su nombre: así se enseña aunque no salga en la búsqueda. */
  value: ProductOption | null
  onChange: (value: ProductOption | null) => void
  /** Busca `text` (vacío al abrir) y devuelve los primeros. Si falla, que lance ApiError (unwrapAction). */
  search: (text: string) => Promise<ProductOption[]>
  placeholder?: string
  emptyMessage?: string
  /** Texto de la opción que lo deja sin elegir; null si es obligatorio. */
  clearLabel?: string | null
  hint?: string
  error?: string
  disabled?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<Found>(null)
  const timer = useRef<number | undefined>(undefined)
  // Solo cuenta la última búsqueda, aunque otra anterior conteste después.
  const lastRef = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function find(text: string, delay = 0) {
    const turn = ++lastRef.current
    window.clearTimeout(timer.current)
    setQuery(text)
    setFound(null)
    const run = async () => {
      const next: Found = await search(text.trim()).then(
        (options) => ({ options }),
        (err: unknown) => ({ failure: errorMessage(err) }),
      )
      if (turn === lastRef.current) setFound(next)
    }
    if (delay) timer.current = window.setTimeout(() => void run(), delay)
    else void run()
  }

  function choose(next: ProductOption | null) {
    onChange(next)
    setOpen(false)
  }

  return (
    <Field id={id} label={label} hint={hint} error={error} className={className}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (next) find("")
        }}
      >
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              role="combobox"
              id={id}
              aria-label={`${label}: ${value?.name ?? placeholder}`}
              aria-expanded={open}
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={describedBy(id, { error, hint })}
              disabled={disabled}
              className="h-9 w-full justify-between font-normal"
            />
          }
        >
          <span className={cn("truncate", !value && "text-muted-foreground")}>{value?.name ?? placeholder}</span>
          <ChevronsUpDownIcon aria-hidden className="opacity-50" />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--anchor-width) min-w-64 p-0">
          <Command shouldFilter={false} label={label}>
            <CommandInput placeholder="Buscar…" value={query} onValueChange={(text) => find(text, SEARCH_DELAY_MS)} />
            <p role="status" className={found && "options" in found && found.options.length > 0 ? "sr-only" : "px-3 py-4 text-center text-sm text-muted-foreground empty:hidden"}>
              {!found ? "Buscando…" : "failure" in found ? found.failure : found.options.length === 0 ? emptyMessage : `${found.options.length} resultados`}
            </p>
            {found && "failure" in found && (
              <Button variant="outline" size="sm" className="mx-auto mb-3" onClick={() => find(query)}>
                Reintentar
              </Button>
            )}
            <CommandList>
              <CommandGroup>
                {found && "options" in found && found.options.map((o) => (
                  <CommandItem key={o.id} value={o.id} onSelect={() => choose(o)}>
                    <CheckIcon aria-hidden className={o.id === value?.id ? undefined : "invisible"} />
                    <span className="min-w-0 flex-1">
                      {o.name}
                      {o.detail && <span className="block text-xs text-muted-foreground">{o.detail}</span>}
                    </span>
                  </CommandItem>
                ))}
                {value && clearLabel && (
                  <CommandItem value="__clear__" onSelect={() => choose(null)}>
                    <XIcon aria-hidden />
                    {clearLabel}
                  </CommandItem>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </Field>
  )
}
