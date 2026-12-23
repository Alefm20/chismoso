"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import type {
  JobSource,
  SearchDefinition,
  SearchFrequency,
  SourcePath,
  SourcePurpose,
  TriggerKind,
} from "@/lib/api/search-types"
import { createSearch, updateSearch } from "@/server-actions/search"
import { notifySearchLaunched } from "@/components/app/search-activity/search-activity-tray"
import {
  PURPOSE_ORDER,
  TRIGGER_ORDER,
  commonTriggers,
  frequencyLabel,
  parseList,
  pathLabel,
  purposeHelp,
  purposeLabel,
  triggerHelp,
  triggerLabel,
} from "./labels"

const PATH_ORDER: SourcePath[] = ["PORTAL", "OVERTURE", "OSM", "GOOGLE_MAPS", "WEB_PROSPECTING"]
const FREQUENCIES: SearchFrequency[] = ["DAILY", "EVERY_12H", "WEEKLY"]

// Formulario de una búsqueda dinámica: se usa al crearla (modal «Nueva
// búsqueda») y al editarla (Programar/Editar). En edición la vía y las
// fuentes quedan fijas: para buscar en otras fuentes se crea otra búsqueda.
export function SearchForm({
  sources,
  initial,
  onDone,
}: {
  sources: JobSource[]
  initial?: SearchDefinition
  onDone: () => void
}) {
  const isEdit = Boolean(initial)
  const enabledSources = sources.filter((s) => s.enabled)
  const [purpose, setPurpose] = useState<SourcePurpose>(initial?.purpose ?? "JOBS")
  // Solo las fuentes activas que sirven para el objetivo elegido.
  const purposeSources = enabledSources.filter((s) => s.purposes.includes(purpose))
  const availablePaths = PATH_ORDER.filter((p) => purposeSources.some((s) => s.path === p))

  const [name, setName] = useState(initial?.name ?? "")
  const [path, setPath] = useState<SourcePath>(initial?.path ?? availablePaths[0] ?? "PORTAL")
  const [sourceIds, setSourceIds] = useState<string[]>(
    initial?.sources.map((s) => s.sourceId) ?? [],
  )
  const [terms, setTerms] = useState(initial?.terms.join(", ") ?? "")
  const [zones, setZones] = useState(initial?.zones.join(", ") ?? "")
  const [technologies, setTechnologies] = useState(initial?.technologies.join(", ") ?? "")
  const [triggers, setTriggers] = useState<TriggerKind[]>(initial?.triggers ?? ["MANUAL", "AGENT"])
  const [frequency, setFrequency] = useState<SearchFrequency | null>(initial?.frequency ?? null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const pathSources = isEdit
    ? (initial?.sources.map((s) => s.source) ?? [])
    : purposeSources.filter((s) => s.path === path)
  const selectedSources = isEdit
    ? pathSources
    : pathSources.filter((s) => sourceIds.includes(s.id))
  const allowed = commonTriggers(selectedSources)
  // Solo cuentan los activadores que siguen admitidos por las fuentes.
  const effectiveTriggers = TRIGGER_ORDER.filter((t) => triggers.includes(t) && allowed.includes(t))
  const scheduled = effectiveTriggers.includes("SCHEDULED")

  function blockedReason(trigger: TriggerKind): string | null {
    if (selectedSources.length === 0) return "Elige al menos una fuente"
    const blocking = selectedSources.filter((s) => !s.allowedTriggers.includes(trigger))
    if (blocking.length === 0) return null
    return `${blocking.map((s) => s.name).join(", ")} no admite ${triggerLabel[trigger]}`
  }

  function toggleSource(id: string) {
    setSourceIds((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]))
  }

  function toggleTrigger(trigger: TriggerKind, checked: boolean) {
    setTriggers((prev) => (checked ? [...prev, trigger] : prev.filter((t) => t !== trigger)))
  }

  const baseValid =
    name.trim().length > 0 &&
    selectedSources.length > 0 &&
    effectiveTriggers.length > 0 &&
    (!scheduled || frequency !== null)
  const canLaunch = baseValid && effectiveTriggers.includes("MANUAL")

  function submit(launchNow: boolean) {
    setError(null)
    const criteria = {
      name: name.trim(),
      terms: parseList(terms),
      zones: parseList(zones),
      technologies: parseList(technologies),
      triggers: effectiveTriggers,
      frequency: scheduled ? frequency : null,
    }
    startTransition(async () => {
      if (initial) {
        const result = await updateSearch(initial.id, criteria)
        if (result.error) {
          setError(result.error)
          return
        }
        toast.success("Búsqueda actualizada")
        onDone()
        return
      }
      const result = await createSearch({ ...criteria, path, sourceIds, purpose, launchNow })
      if (result.error) {
        setError(result.error)
        return
      }
      if (launchNow) notifySearchLaunched()
      else toast.success("Búsqueda guardada")
      onDone()
    })
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (isEdit ? baseValid : canLaunch) submit(!isEdit)
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="search-name">Nombre</Label>
        <Input
          id="search-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="TypeScript remoto"
        />
      </div>

      {isEdit ? (
        <div className="space-y-1 text-sm">
          <p className="font-medium">Fuentes</p>
          <p className="text-muted-foreground">
            {pathLabel[path]} · {pathSources.map((s) => s.name).join(", ")}
          </p>
        </div>
      ) : (
        <>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">¿Qué buscas?</legend>
            <RadioGroup
              value={purpose}
              onValueChange={(value) => {
                const next = value as SourcePurpose
                setPurpose(next)
                const nextPaths = PATH_ORDER.filter((p) =>
                  enabledSources.some((s) => s.path === p && s.purposes.includes(next)),
                )
                setPath(nextPaths[0] ?? "PORTAL")
                setSourceIds([])
              }}
              className="grid gap-2 sm:grid-cols-3"
            >
              {PURPOSE_ORDER.map((p) => (
                <label key={p} className="flex items-start gap-2 rounded-lg border border-border p-2 text-sm">
                  <RadioGroupItem value={p} aria-label={purposeLabel[p]} className="mt-0.5" />
                  <span>
                    <span className="font-medium">{purposeLabel[p]}</span>
                    <span className="block text-xs text-muted-foreground">{purposeHelp[p]}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Vía</legend>
            {availablePaths.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No hay fuentes activas. Activa alguna en el catálogo.
              </p>
            ) : (
              <RadioGroup
                value={path}
                onValueChange={(value) => {
                  setPath(value as SourcePath)
                  setSourceIds([])
                }}
                className="flex flex-wrap gap-x-4 gap-y-2"
              >
                {availablePaths.map((p) => (
                  <label key={p} className="flex items-center gap-2 text-sm">
                    <RadioGroupItem value={p} aria-label={pathLabel[p]} />
                    {pathLabel[p]}
                  </label>
                ))}
              </RadioGroup>
            )}
          </fieldset>

          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Fuentes</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {pathSources.map((source) => (
                <label key={source.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    aria-label={source.name}
                    checked={sourceIds.includes(source.id)}
                    onCheckedChange={() => toggleSource(source.id)}
                  />
                  {source.name}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="search-terms">Términos</Label>
          <Input
            id="search-terms"
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            placeholder="backend, typescript"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="search-zones">Zonas</Label>
          <Input
            id="search-zones"
            value={zones}
            onChange={(e) => setZones(e.target.value)}
            placeholder="remoto, valencia"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="search-tech">Tecnologías</Label>
          <Input
            id="search-tech"
            value={technologies}
            onChange={(e) => setTechnologies(e.target.value)}
            placeholder="node, react"
          />
        </div>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">Separa los valores con comas.</p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Activadores</legend>
        {TRIGGER_ORDER.map((trigger) => {
          const reason = blockedReason(trigger)
          const checked = effectiveTriggers.includes(trigger)
          return (
            <div key={trigger} className="space-y-0.5">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  aria-label={`${triggerLabel[trigger]}: ${triggerHelp[trigger]}`}
                  checked={checked}
                  disabled={reason !== null}
                  onCheckedChange={(value) => toggleTrigger(trigger, value === true)}
                />
                <span className="font-medium">{triggerLabel[trigger]}</span>
                <span className="text-muted-foreground">· {triggerHelp[trigger]}</span>
              </label>
              {reason && selectedSources.length > 0 && (
                <p className="pl-6 text-xs text-muted-foreground">{reason}</p>
              )}
            </div>
          )
        })}

        {scheduled && (
          <RadioGroup
            value={frequency ?? ""}
            onValueChange={(value) => setFrequency(value as SearchFrequency)}
            className="flex flex-wrap gap-x-4 gap-y-2 pl-6"
            aria-label="Frecuencia"
          >
            {FREQUENCIES.map((f) => (
              <label key={f} className="flex items-center gap-2 text-sm">
                <RadioGroupItem value={f} aria-label={frequencyLabel[f]} />
                {frequencyLabel[f]}
              </label>
            ))}
          </RadioGroup>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {isEdit ? (
          <Button type="submit" size="sm" disabled={isPending || !baseValid}>
            {isPending ? "Guardando…" : "Guardar cambios"}
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isPending || !baseValid}
              onClick={() => submit(false)}
            >
              Solo guardar
            </Button>
            <Button type="submit" size="sm" disabled={isPending || !canLaunch}>
              {isPending ? "Guardando…" : "Guardar y lanzar ahora"}
            </Button>
          </>
        )}
      </div>
    </form>
  )
}
