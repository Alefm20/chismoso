"use client"

import { useEffect, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { Switch } from "@/components/ui/switch"
import type { CompanyMapFacets, FacetCount } from "@/lib/api/company-types"
import { cn } from "cn"
import { ENUM_LABELS, FILTER_TITLES, type MapSearch } from "./query"

type EnumKey = "status" | "relationship" | "certainty" | "path" | "discoveredBy"
type OpenKey = "industry" | "country" | "city"

interface Option {
  value: string
  label: string
  count: number
}

function FacetGroup({
  title,
  options,
  selected,
  onToggle,
  limit = 8,
  defaultOpen = true,
}: {
  title: string
  options: Option[]
  selected: string[]
  onToggle: (value: string) => void
  limit?: number
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [all, setAll] = useState(false)
  if (options.length === 0 && selected.length === 0) return null
  const shown = all ? options : options.slice(0, limit)
  // Un valor seleccionado nunca queda oculto tras "Ver más".
  const extra = options.filter((o) => selected.includes(o.value) && !shown.includes(o))
  const visible = [...shown, ...extra]
  return (
    <section className="border-b border-border py-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between rounded-md px-1 py-1.5 text-sm font-medium hover:bg-muted"
      >
        <span>
          {title}
          {selected.length > 0 && (
            <span className="ml-2 rounded-full bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">
              {selected.length}
            </span>
          )}
        </span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5">
          {visible.map((o) => (
            <li key={o.value}>
              <label
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-muted",
                  o.count === 0 && !selected.includes(o.value) && "opacity-50",
                )}
              >
                <Checkbox checked={selected.includes(o.value)} onCheckedChange={() => onToggle(o.value)} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{o.count}</span>
              </label>
            </li>
          ))}
          {options.length > limit && (
            <li>
              <button
                type="button"
                onClick={() => setAll(!all)}
                className="px-1 py-1 text-xs text-primary hover:underline"
              >
                {all ? "Ver menos" : `Ver más (${options.length - limit})`}
              </button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

function enumOptions(key: EnumKey, facet: FacetCount[], selected: string[]): Option[] {
  const counts = new Map(facet.map((f) => [f.value, f.count]))
  return Object.entries(ENUM_LABELS[key]).map(([value, label]) => ({
    value,
    label,
    count: counts.get(value) ?? 0,
  })).filter((o) => o.count > 0 || selected.includes(o.value))
}

function freeOptions(facet: FacetCount[], selected: string[]): Option[] {
  const options = facet.map((f) => ({ value: f.value, label: f.value, count: f.count }))
  for (const s of selected) {
    if (!options.some((o) => o.value.toLowerCase() === s.toLowerCase())) {
      options.unshift({ value: s, label: s, count: 0 })
    }
  }
  return options
}

function toggle<T>(list: T[], value: T) {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

function ScoreSlider({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => {
    if (draft === value) return
    const t = setTimeout(() => onCommit(draft), 350)
    return () => clearTimeout(t)
  }, [draft, value, onCommit])
  return (
    <section className="border-b border-border px-1 py-3">
      <label htmlFor="map-score-min" className="flex items-center justify-between text-sm font-medium">
        <span>Encaje mínimo</span>
        <span className="tabular-nums text-muted-foreground">{draft === 0 ? "Cualquiera" : `≥ ${draft}`}</span>
      </label>
      <input
        id="map-score-min"
        type="range"
        min={0}
        max={100}
        step={5}
        value={draft}
        onChange={(e) => setDraft(Number(e.target.value))}
        className="mt-2 w-full accent-primary"
      />
    </section>
  )
}

function ToggleRow({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between px-1 py-2 text-sm">
      <label htmlFor={id}>{label}</label>
      <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

export function MapFilters({
  search,
  facets,
  onChange,
}: {
  search: MapSearch
  facets: CompanyMapFacets
  onChange: (next: MapSearch) => void
}) {
  const enums: EnumKey[] = ["status", "relationship", "certainty", "discoveredBy", "path"]
  const open: OpenKey[] = ["industry", "country", "city"]
  return (
    <div>
      <ScoreSlider key={search.scoreMin ?? 0} value={search.scoreMin ?? 0} onCommit={(v) => onChange({ ...search, scoreMin: v || undefined })} />
      <div className="border-b border-border">
        <ToggleRow
          id="map-has-signals"
          label="Solo con señales de contratación"
          checked={Boolean(search.hasSignals)}
          onChange={(v) => onChange({ ...search, hasSignals: v || undefined })}
        />
        <ToggleRow
          id="map-has-contacts"
          label="Solo con contacto"
          checked={Boolean(search.hasContacts)}
          onChange={(v) => onChange({ ...search, hasContacts: v || undefined })}
        />
      </div>
      {enums.map((key) => (
        <FacetGroup
          key={key}
          title={FILTER_TITLES[key]}
          options={enumOptions(key, facets[key], search[key])}
          selected={search[key]}
          onToggle={(v) => onChange({ ...search, [key]: toggle<string>(search[key], v) })}
          defaultOpen={key === "status" || key === "relationship"}
        />
      ))}
      {open.map((key) => (
        <FacetGroup
          key={key}
          title={FILTER_TITLES[key]}
          options={freeOptions(facets[key], search[key] ? [search[key]!] : [])}
          selected={search[key] ? [search[key]!] : []}
          // Un solo valor a la vez (la API compara por igualdad).
          onToggle={(v) => onChange({ ...search, [key]: search[key]?.toLowerCase() === v.toLowerCase() ? undefined : v })}
          defaultOpen={key === "city"}
        />
      ))}
      <FacetGroup
        title={FILTER_TITLES.technologies}
        options={freeOptions(facets.technologies, search.technologies)}
        selected={search.technologies}
        onToggle={(v) => onChange({ ...search, technologies: toggle(search.technologies, v) })}
        defaultOpen={false}
      />
    </div>
  )
}
