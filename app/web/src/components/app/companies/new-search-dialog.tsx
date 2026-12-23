"use client"

import { useEffect, useState, useTransition, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, Loader2, Map, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type {
  CompanyRelationship,
  CompanySearchCategory,
  CompanySearchRun,
} from "@/lib/api/company-types"
import {
  getCompanySearchRun,
  launchCompanySearch,
  listCompanySearchCategories,
} from "@/server-actions/company-searches"
import { relationshipLabel } from "./query"
import { useOptionalAssistant } from "@/components/assistant/state/assistant-provider"

const POLL_MS = 2000
// Si falla la consulta del run se reintenta con backoff exponencial; tras
// MAX_POLL_FAILURES fallos seguidos se para y se ofrece reintentar a mano.
export const MAX_POLL_FAILURES = 5
export function pollDelay(failures: number) {
  return Math.min(POLL_MS * 2 ** failures, 30_000)
}

type Step = "choose" | "osm"

// Punto de entrada a las búsquedas de empresas (DEC-042). S2 activa la vía
// OSM; S4 activa el asistente (abre el widget global con el formulario).
export function NewSearchDialog() {
  const [open, setOpen] = useState(false)
  const assistant = useOptionalAssistant()
  const [step, setStep] = useState<Step>("choose")

  function onOpenChange(next: boolean) {
    setOpen(next)
    if (!next) setStep("choose")
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button />}>Nueva búsqueda</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        {step === "choose" ? (
          <>
            <DialogHeader>
              <DialogTitle>Nueva búsqueda de empresas</DialogTitle>
              <DialogDescription>Elige cómo quieres descubrir nuevas empresas.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => setStep("osm")}
                className="flex items-start gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Map className="mt-0.5 size-5 shrink-0 text-primary" />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Búsqueda en mapa (OSM)</span>
                  <span className="block text-xs text-muted-foreground">
                    Busca negocios por zona y categoría sobre OpenStreetMap.
                  </span>
                </span>
              </button>
              <button
                type="button"
                disabled={!assistant}
                onClick={() => {
                  onOpenChange(false)
                  assistant?.openNew()
                }}
                className="flex items-start gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Sparkles className="mt-0.5 size-5 shrink-0 text-primary" />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Asistente</span>
                  <span className="block text-xs text-muted-foreground">
                    Describe qué empresas buscas y el asistente las propone.
                  </span>
                </span>
              </button>
            </div>
          </>
        ) : (
          <OsmSearchForm onBack={() => setStep("choose")} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function OsmSearchForm({ onBack }: { onBack: () => void }) {
  const router = useRouter()
  const [categories, setCategories] = useState<CompanySearchCategory[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [relationship, setRelationship] = useState<CompanyRelationship>("CLIENT")
  const [run, setRun] = useState<CompanySearchRun | null>(null)
  const [isPending, startTransition] = useTransition()

  useEffect(() => {
    let cancelled = false
    listCompanySearchCategories().then((result) => {
      if (cancelled) return
      if (result.error) toast.error(`No se pudo cargar el catálogo: ${result.error}`)
      setCategories(result.data ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Sigue el run hasta que el worker lo cierre; al terminar, refresca la
  // tabla/mapa (la server action ya revalida /companies).
  const [pollFailures, setPollFailures] = useState(0)
  const [pollError, setPollError] = useState<string | null>(null)
  const runId = run?.id
  const running = run?.status === "RUNNING"
  const pollStopped = pollFailures >= MAX_POLL_FAILURES
  useEffect(() => {
    if (!runId || !running || pollStopped) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const result = await getCompanySearchRun(runId).catch((err: unknown) => ({
        data: undefined,
        error: err instanceof Error ? err.message : String(err),
      }))
      if (cancelled) return
      if (result.error || !result.data) {
        setPollError(result.error ?? "No se pudo consultar la búsqueda")
        setPollFailures((n) => n + 1)
        return
      }
      setPollFailures(0)
      setPollError(null)
      setRun(result.data)
      if (result.data.status !== "RUNNING") router.refresh()
    }, pollDelay(pollFailures))
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [runId, running, run, router, pollFailures, pollStopped])

  function retryPolling() {
    setPollError(null)
    setPollFailures(0)
  }

  function resetRun() {
    retryPolling()
    setRun(null)
  }

  function toggle(key: string) {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const zone = String(form.get("zone") ?? "").trim()
    const limit = Number(form.get("limit") ?? 50)
    if (selected.length === 0) {
      toast.error("Elige al menos una categoría")
      return
    }
    if (zone.length < 2) {
      toast.error("Indica una zona")
      return
    }
    startTransition(async () => {
      const result = await launchCompanySearch({ categories: selected, zone, relationship, limit })
      if (result.error || !result.data) {
        toast.error(result.error ?? "No se pudo lanzar la búsqueda")
        return
      }
      setRun(result.data)
    })
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Búsqueda en mapa (OSM)</DialogTitle>
        <DialogDescription>
          Datos de OpenStreetMap. Las empresas encontradas se añaden con su ubicación y sin
          duplicar las que ya conoces.
        </DialogDescription>
      </DialogHeader>

      {run ? (
        <RunStatus
          run={run}
          onNew={resetRun}
          pollError={pollStopped ? pollError : null}
          onRetry={retryPolling}
        />
      ) : (
        <form onSubmit={onSubmit} className="grid gap-4">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Categorías *</legend>
            {categories === null ? (
              <p className="text-sm text-muted-foreground">Cargando categorías…</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {categories.map((c) => {
                  const active = selected.includes(c.key)
                  return (
                    <Button
                      key={c.key}
                      type="button"
                      size="sm"
                      variant={active ? "default" : "outline"}
                      aria-pressed={active}
                      onClick={() => toggle(c.key)}
                    >
                      {c.label}
                    </Button>
                  )
                })}
              </div>
            )}
          </fieldset>
          <div className="grid gap-1.5">
            <Label htmlFor="osm-zone">Zona *</Label>
            <Input id="osm-zone" name="zone" placeholder="Ruzafa, Valencia" required minLength={2} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Relación</Label>
              <Select
                value={relationship}
                items={relationshipLabel}
                onValueChange={(v) => v && setRelationship(v as CompanyRelationship)}
              >
                <SelectTrigger aria-label="Relación" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(relationshipLabel).map(([v, l]) => (
                    <SelectItem key={v} value={v}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="osm-limit">Límite de resultados</Label>
              <Input id="osm-limit" name="limit" type="number" min={1} max={200} defaultValue={50} />
            </div>
          </div>
          <DialogFooter className="sm:justify-between">
            <Button type="button" variant="ghost" onClick={onBack}>
              <ArrowLeft /> Volver
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Lanzando…" : "Buscar"}
            </Button>
          </DialogFooter>
        </form>
      )}
    </>
  )
}

export function RunStatus({
  run,
  onNew,
  pollError,
  onRetry,
}: {
  run: CompanySearchRun
  onNew: () => void
  pollError: string | null
  onRetry: () => void
}) {
  if (run.status === "RUNNING" && pollError) {
    return (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">{run.searchDefinition.name}</p>
        <p role="alert" className="text-sm text-destructive">
          No se pudo consultar el estado de la búsqueda: {pollError}. La búsqueda puede seguir en
          marcha.
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onNew}>
            Nueva búsqueda
          </Button>
          <Button type="button" onClick={onRetry}>
            Reintentar
          </Button>
        </DialogFooter>
      </div>
    )
  }
  return (
    <div className="grid gap-4" aria-live="polite">
      <p className="text-sm text-muted-foreground">{run.searchDefinition.name}</p>
      {run.status === "RUNNING" && (
        <p className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" /> Buscando en OpenStreetMap… (el worker debe
          estar en marcha)
        </p>
      )}
      {run.status === "COMPLETED" && (
        <p className="text-sm">
          Búsqueda terminada: <strong>{run.newCount}</strong> empresas nuevas
          {run.duplicateCount > 0 && `, ${run.duplicateCount} ya conocidas`}.
        </p>
      )}
      {run.status === "FAILED" && (
        <p role="alert" className="text-sm text-destructive">
          La búsqueda falló{run.errors?.message ? `: ${run.errors.message}` : "."}
        </p>
      )}
      {run.status !== "RUNNING" && (
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onNew}>
            Nueva búsqueda
          </Button>
        </DialogFooter>
      )}
    </div>
  )
}
