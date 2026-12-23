"use client"

import { useState, useTransition, type FormEvent } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  certaintyLabel,
  classificationLabel,
  discoveredByLabel,
  pathLabel,
  relationshipLabel,
  sortLabel,
  statusLabel,
} from "./query"

const TEXT_FIELDS = [
  { key: "industry", placeholder: "Sector" },
  { key: "country", placeholder: "País" },
  { key: "city", placeholder: "Ciudad" },
  { key: "metroArea", placeholder: "Zona (CDMX, ZM, REMOTE)" },
  { key: "technologies", placeholder: "Tecnologías (coma)" },
] as const

const TEXT_MAX_LENGTH = 200 // igual que el límite de GET /company-targets

function textFromParams(params: { get(key: string): string | null }): Record<string, string> {
  return Object.fromEntries(
    ["q", ...TEXT_FIELDS.map((f) => f.key)].map((k) => [k, params.get(k) ?? ""]),
  )
}

function FilterSelect({
  label,
  allLabel,
  labels,
  value,
  onChange,
  disabled,
}: {
  label: string
  allLabel: string
  labels: Record<string, string>
  value: string
  onChange: (value: string | null) => void
  disabled?: boolean
}) {
  return (
    <Select
      value={value}
      items={{ "": allLabel, ...labels }}
      onValueChange={(v) => onChange(v ? String(v) : null)}
      disabled={disabled}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="">{allLabel}</SelectItem>
        {Object.entries(labels).map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// Buscador y filtros de Empresas: todo vive en los searchParams (la página
// de servidor los traduce a la query de GET /company-targets).
export function CompanyTargetFilters() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [isPending, startTransition] = useTransition()
  const [text, setText] = useState<Record<string, string>>(() => textFromParams(searchParams))
  // Al navegar atrás/adelante la URL cambia sin pasar por el formulario: se
  // reajusta el estado durante el render (patrón de React para estado
  // derivado de props) para que los inputs reflejen siempre la URL.
  const paramsKey = searchParams.toString()
  const [syncedKey, setSyncedKey] = useState(paramsKey)
  if (syncedKey !== paramsKey) {
    setSyncedKey(paramsKey)
    setText(textFromParams(searchParams))
  }

  function push(update: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams.toString())
    update(params)
    params.delete("page") // cualquier cambio de criterio vuelve a la página 1
    startTransition(() => router.push(`${pathname}?${params.toString()}`))
  }

  function setParam(key: string, value: string | null) {
    push((params) => (value ? params.set(key, value) : params.delete(key)))
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    push((params) => {
      for (const [key, value] of Object.entries(text)) {
        if (value.trim()) params.set(key, value.trim())
        else params.delete(key)
      }
    })
  }

  function clearAll() {
    setText(Object.fromEntries(Object.keys(text).map((k) => [k, ""])))
    startTransition(() => router.push(pathname))
  }

  const hasAny = [...searchParams.keys()].some((k) => k !== "page" && k !== "sort")

  return (
    <div className="space-y-2" aria-busy={isPending}>
      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2" role="search">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Buscar empresas"
            placeholder="Buscar por nombre, descripción o dominio"
            className="pl-8"
            maxLength={TEXT_MAX_LENGTH}
            value={text.q}
            onChange={(e) => setText((t) => ({ ...t, q: e.target.value }))}
          />
        </div>
        {TEXT_FIELDS.map((field) => (
          <Input
            key={field.key}
            aria-label={field.placeholder}
            placeholder={field.placeholder}
            className="w-36"
            maxLength={field.key === "technologies" ? undefined : TEXT_MAX_LENGTH}
            value={text[field.key]}
            onChange={(e) => setText((t) => ({ ...t, [field.key]: e.target.value }))}
          />
        ))}
        <Button type="submit" size="sm" disabled={isPending}>
          Buscar
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label="Relación"
          allLabel="Todas las relaciones"
          labels={relationshipLabel}
          value={searchParams.get("relationship") ?? ""}
          onChange={(v) => setParam("relationship", v)}
          disabled={isPending}
        />
        <FilterSelect
          label="Estado"
          allLabel="Todos los estados"
          labels={statusLabel}
          value={searchParams.get("status") ?? ""}
          onChange={(v) => setParam("status", v)}
          disabled={isPending}
        />
        <FilterSelect
          label="Certeza"
          allLabel="Todas las certezas"
          labels={certaintyLabel}
          value={searchParams.get("certainty") ?? ""}
          onChange={(v) => setParam("certainty", v)}
          disabled={isPending}
        />
        <FilterSelect
          label="Vía"
          allLabel="Todas las vías"
          labels={pathLabel}
          value={searchParams.get("path") ?? ""}
          onChange={(v) => setParam("path", v)}
          disabled={isPending}
        />
        <FilterSelect
          label="Origen"
          allLabel="Todos los orígenes"
          labels={discoveredByLabel}
          value={searchParams.get("discoveredBy") ?? ""}
          onChange={(v) => setParam("discoveredBy", v)}
          disabled={isPending}
        />
        <FilterSelect
          label="Clasificación"
          allLabel="Todas las clasificaciones"
          labels={classificationLabel}
          value={searchParams.get("classification") ?? ""}
          onChange={(v) => setParam("classification", v)}
          disabled={isPending}
        />
        <FilterSelect
          label="Ordenar por"
          allLabel="Orden: prioridad"
          labels={Object.fromEntries(
            Object.entries(sortLabel)
              .filter(([k]) => k !== "priority")
              .map(([k, l]) => [k, `Orden: ${l.toLowerCase()}`]),
          )}
          value={searchParams.get("sort") ?? ""}
          onChange={(v) => setParam("sort", v)}
          disabled={isPending}
        />
        {hasAny && (
          <Button variant="ghost" size="sm" onClick={clearAll} disabled={isPending}>
            <X className="size-4" />
            Limpiar filtros
          </Button>
        )}
      </div>
    </div>
  )
}
