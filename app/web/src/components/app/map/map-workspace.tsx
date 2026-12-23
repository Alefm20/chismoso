"use client"

import dynamic from "next/dynamic"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import type { Map as LeafletMap } from "leaflet"
import {
  Filter,
  Layers,
  LocateFixed,
  Maximize,
  MapPinOff,
  Minus,
  Plus,
  Search,
  Table2,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { CompanyMapResult } from "@/lib/api/company-types"
import { cn } from "cn"
import type { BaseLayer, CanvasPoint } from "./map-canvas"
import { MapDetailPanel } from "./map-detail-panel"
import { MapFilters } from "./map-filters"
import { MapResultsList } from "./map-results-list"
import {
  compareByRelevance,
  countBuckets,
  inBounds,
  legendFor,
  pointColor,
  bucketKey,
  type MapBounds,
} from "./map-style"
import {
  COLOR_BY_LABEL,
  EMPTY_MAP_SEARCH,
  filterChips,
  searchToParams,
  tableHrefFromMap,
  type ColorBy,
  type MapSearch,
  type MapUiState,
} from "./query"

// Leaflet toca `window` al importarse: solo en cliente, sin SSR.
const MapCanvas = dynamic(() => import("./map-canvas"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-none" />,
})

function Kpi({
  label,
  value,
  onClick,
  active,
  href,
}: {
  label: string
  value: number
  onClick?: () => void
  active?: boolean
  href?: string
}) {
  const cls = cn(
    "rounded-lg border border-border bg-popover/95 px-3 py-1.5 text-left shadow-sm backdrop-blur",
    (onClick || href) && "transition-colors hover:bg-muted",
    active && "border-primary bg-primary/10",
  )
  const body = (
    <>
      <span className="block text-lg font-semibold leading-none tabular-nums">{value.toLocaleString("es-ES")}</span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  )
  if (href) return <Link href={href} className={cls}>{body}</Link>
  if (onClick) return <button type="button" onClick={onClick} aria-pressed={active} className={cls}>{body}</button>
  return <div className={cls}>{body}</div>
}

export function MapWorkspace({
  data,
  search: serverSearch,
  ui,
}: {
  data: CompanyMapResult
  search: MapSearch
  ui: MapUiState
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [isPending, startTransition] = useTransition()
  const [search, setOptimisticSearch] = useOptimistic(serverSearch)
  const [colorBy, setColorByState] = useState<ColorBy>(ui.colorBy)
  const [selectedId, setSelectedState] = useState<string | null>(ui.selected ?? null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [baseLayer, setBaseLayer] = useState<BaseLayer>("map")
  const [bounds, setBounds] = useState<MapBounds | null>(null)
  const [onlyInView, setOnlyInView] = useState(true)
  // null = por defecto: abierto en escritorio, cerrado en móvil (sin leer window en el render).
  const [panelPref, setPanelPref] = useState<boolean | null>(null)
  const [map, setMap] = useState<LeafletMap | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [qDraft, setQDraft] = useState(serverSearch.q ?? "")
  // Si el servidor devuelve otro texto (p. ej. al quitar el chip), el campo lo sigue.
  const [prevQ, setPrevQ] = useState(serverSearch.q)
  if (prevQ !== serverSearch.q) {
    setPrevQ(serverSearch.q)
    setQDraft(serverSearch.q ?? "")
  }

  const togglePanel = () => {
    const desktop = window.matchMedia("(min-width: 768px)").matches
    setPanelPref(!(panelPref ?? desktop))
  }

  // URL: los filtros recargan datos en servidor; color y selección solo
  // reescriben la URL (sin recarga) para que el enlace reproduzca la vista.
  const buildUrl = useCallback(
    (s: MapSearch, color: ColorBy, selected: string | null) => {
      const sp = searchToParams(s)
      if (color !== "status") sp.set("colorBy", color)
      if (selected) sp.set("selected", selected)
      const qs = sp.toString()
      return qs ? `${pathname}?${qs}` : pathname
    },
    [pathname],
  )

  const applySearch = useCallback(
    (next: MapSearch) => {
      startTransition(() => {
        setOptimisticSearch(next)
        router.replace(buildUrl(next, colorBy, selectedId), { scroll: false })
      })
    },
    [router, buildUrl, colorBy, selectedId, setOptimisticSearch],
  )

  const setColorBy = (next: ColorBy) => {
    setColorByState(next)
    setHidden(new Set())
    window.history.replaceState(null, "", buildUrl(search, next, selectedId))
  }
  const select = useCallback(
    (id: string | null) => {
      setSelectedState(id)
      window.history.replaceState(null, "", buildUrl(search, colorBy, id))
    },
    [buildUrl, search, colorBy],
  )

  // La búsqueda por texto espera a que se deje de teclear.
  useEffect(() => {
    if ((qDraft.trim() || undefined) === search.q) return
    const t = setTimeout(() => applySearch({ ...search, q: qDraft.trim() || undefined }), 400)
    return () => clearTimeout(t)
  }, [qDraft, search, applySearch])

  // Atajos: "/" o ⌘/Ctrl+K enfocan la búsqueda; Esc cierra el detalle.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = (e.target as HTMLElement | null)?.closest("input, textarea, [contenteditable]")
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault()
        searchInputRef.current?.focus()
      } else if (e.key === "Escape" && selectedId && !typing) {
        select(null)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selectedId, select])

  const chips = filterChips(search)
  const legend = legendFor(colorBy)
  const bucketCounts = useMemo(() => countBuckets(data.items, colorBy), [data.items, colorBy])
  const shown = useMemo(
    () => data.items.filter((p) => !hidden.has(bucketKey(p, colorBy))),
    [data.items, hidden, colorBy],
  )
  const canvasPoints = useMemo<CanvasPoint[]>(
    () =>
      shown.map((p) => ({
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        name: p.name,
        color: pointColor(p, colorBy),
        signals: p.signalsCount > 0,
        tooltip: `${escapeHtml(p.name)}<br/><small>${escapeHtml(
          [p.industry, `Encaje ${p.score !== null ? Math.round(p.score) : "—"}`].filter(Boolean).join(" · "),
        )}</small>`,
      })),
    [shown, colorBy],
  )
  const listPoints = useMemo(
    () => shown.filter((p) => !onlyInView || inBounds(p, bounds)).sort(compareByRelevance),
    [shown, onlyInView, bounds],
  )
  const selectedPoint = data.items.find((p) => p.id === selectedId) ?? null
  const contacted = data.items.filter((p) => p.status === "CONTACTED").length
  const withSignals = data.items.filter((p) => p.signalsCount > 0).length
  const tableHref = tableHrefFromMap(search)
  const fitKey = searchToParams(serverSearch).toString()

  const onReady = useCallback((m: LeafletMap) => setMap(m), [])
  const fitResults = () => {
    if (!map || shown.length === 0) return
    map.fitBounds(
      shown.map((p) => [p.lat, p.lng] as [number, number]),
      { padding: [48, 48], maxZoom: 15 },
    )
  }
  const locate = () => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => map?.flyTo([pos.coords.latitude, pos.coords.longitude], 13),
      () => {},
    )
  }
  const toggleHidden = (key: string) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const toggleStatusFilter = () =>
    applySearch({
      ...search,
      status: search.status.length === 1 && search.status[0] === "CONTACTED" ? [] : ["CONTACTED"],
    })

  const empty = data.total === 0

  return (
    <div className="relative flex h-full w-full overflow-hidden border-t border-border bg-background">
      {/* Panel izquierdo: filtros y lista */}
      <aside
        aria-label="Filtros y resultados"
        className={cn(
          "z-[1100] flex w-[min(22rem,100%)] shrink-0 flex-col border-r border-border bg-background",
          "max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:shadow-xl",
          panelPref === false && "hidden",
          panelPref === null && "max-md:hidden",
        )}
      >
        <Tabs defaultValue="filters" className="min-h-0 flex-1 gap-0">
          <div className="flex items-center justify-between gap-2 border-b border-border p-2">
            <TabsList className="flex-1">
              <TabsTrigger value="filters">Filtros{chips.length > 0 ? ` (${chips.length})` : ""}</TabsTrigger>
              <TabsTrigger value="list">Lista ({listPoints.length.toLocaleString("es-ES")})</TabsTrigger>
            </TabsList>
            <Button variant="ghost" size="icon" aria-label="Ocultar panel" className="md:hidden" onClick={() => setPanelPref(false)}>
              <X />
            </Button>
          </div>
          <TabsContent value="filters" reveal={false} className="min-h-0 flex-1 overflow-y-auto px-3">
            <MapFilters search={search} facets={data.facets} onChange={applySearch} />
            {chips.length > 0 && (
              <Button variant="ghost" size="sm" className="my-3 w-full" onClick={() => applySearch(EMPTY_MAP_SEARCH)}>
                Limpiar todos los filtros
              </Button>
            )}
          </TabsContent>
          <TabsContent value="list" reveal={false} className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={onlyInView} onChange={(e) => setOnlyInView(e.target.checked)} className="accent-primary" />
                Solo lo visible en el mapa
              </label>
            </div>
            <div className="min-h-0 flex-1">
              <MapResultsList
                points={listPoints}
                colorBy={colorBy}
                selectedId={selectedId}
                onSelect={select}
                onHover={setHoveredId}
                emptyMessage={empty ? "Ninguna empresa cumple los filtros." : "Ninguna empresa en esta zona del mapa."}
              />
            </div>
            {data.withoutLocation > 0 && (
              <Link
                href={tableHref}
                className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground hover:bg-muted"
              >
                <MapPinOff className="size-4 shrink-0" aria-hidden />
                {data.withoutLocation.toLocaleString("es-ES")} sin ubicación: solo visibles en la tabla
              </Link>
            )}
          </TabsContent>
        </Tabs>
      </aside>

      {/* Mapa */}
      <div className="relative min-w-0 flex-1">
        <div className="pointer-events-none absolute inset-x-3 top-3 z-[1000] flex flex-col gap-2">
          <div className="pointer-events-auto flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="bg-popover" aria-expanded={panelPref ?? undefined} onClick={togglePanel}>
              <Filter /> Filtros y lista
              {chips.length > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{chips.length}</span>}
            </Button>
            <div className="relative w-full min-w-48 max-w-80 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                ref={searchInputRef}
                value={qDraft}
                onChange={(e) => setQDraft(e.target.value)}
                placeholder="Buscar empresa…  (/)"
                aria-label="Buscar empresa"
                className="bg-popover pl-8"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground max-sm:sr-only" id="color-by-label">Colorear por</span>
              <Select value={colorBy} items={COLOR_BY_LABEL} onValueChange={(v) => v && setColorBy(v as ColorBy)}>
                <SelectTrigger size="sm" aria-labelledby="color-by-label" className="bg-popover">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(COLOR_BY_LABEL).map(([v, l]) => (
                    <SelectItem key={v} value={v}>{l}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button variant="outline" size="sm" className="bg-popover" nativeButton={false} render={<Link href={tableHref} />}>
              <Table2 /> Ver en tabla
            </Button>
          </div>

          <div className="pointer-events-auto flex flex-wrap gap-2" aria-label="Indicadores">
            <Kpi label="Empresas" value={data.total} />
            <Kpi label="En el mapa" value={shown.length} />
            <Kpi label="Contactadas" value={contacted} onClick={toggleStatusFilter} active={search.status.length === 1 && search.status[0] === "CONTACTED"} />
            <Kpi label="Con señales" value={withSignals} onClick={() => applySearch({ ...search, hasSignals: search.hasSignals ? undefined : true })} active={Boolean(search.hasSignals)} />
            {data.withoutLocation > 0 && <Kpi label="Sin ubicación" value={data.withoutLocation} href={tableHref} />}
          </div>

          {chips.length > 0 && (
            <ul className="pointer-events-auto flex flex-wrap gap-1.5" aria-label="Filtros activos">
              {chips.map((chip) => (
                <li key={chip.id}>
                  <button
                    type="button"
                    onClick={() => applySearch(chip.remove(search))}
                    aria-label={`Quitar filtro ${chip.label}`}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-popover px-2.5 py-0.5 text-xs shadow-sm hover:bg-muted"
                  >
                    {chip.label} <X className="size-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {isPending && <div role="status" aria-label="Actualizando resultados" className="absolute inset-x-0 top-0 z-[1000] h-0.5 animate-pulse bg-primary" />}
        <p className="sr-only" role="status" aria-live="polite">
          {data.total} empresas, {shown.length} en el mapa
        </p>

        <MapCanvas
          points={canvasPoints}
          selectedId={selectedId}
          hoveredId={hoveredId}
          onSelect={select}
          baseLayer={baseLayer}
          fitKey={fitKey}
          onReady={onReady}
          onBounds={setBounds}
        />

        {empty && (
          <div className="absolute inset-0 z-[900] flex items-center justify-center p-6">
            <div className="max-w-sm rounded-lg border border-border bg-popover p-6 text-center shadow-lg">
              <p className="font-medium">Ninguna empresa cumple los filtros</p>
              <p className="mt-1 text-sm text-muted-foreground">Prueba a quitar alguno o limpia todos para ver el conjunto completo.</p>
              {chips.length > 0 && (
                <Button className="mt-4" onClick={() => applySearch(EMPTY_MAP_SEARCH)}>Limpiar filtros</Button>
              )}
            </div>
          </div>
        )}

        {data.truncated && (
          <p role="status" className="absolute bottom-10 left-1/2 z-[1000] -translate-x-1/2 rounded-full border border-border bg-popover px-3 py-1 text-xs shadow">
            Se muestran las {data.items.length.toLocaleString("es-ES")} de más encaje: afina los filtros para ver el resto
          </p>
        )}

        {/* Leyenda clicable */}
        <div className="absolute bottom-8 left-3 z-[1000] max-w-[calc(100%-6rem)] rounded-lg border border-border bg-popover/95 p-2 text-xs shadow backdrop-blur">
          <p className="mb-1 font-medium">{COLOR_BY_LABEL[colorBy]}</p>
          <ul className="space-y-0.5">
            {legend.map((b) => {
              const count = bucketCounts.get(b.key) ?? 0
              const off = hidden.has(b.key)
              return (
                <li key={b.key}>
                  <button
                    type="button"
                    aria-pressed={!off}
                    disabled={count === 0}
                    onClick={() => toggleHidden(b.key)}
                    className={cn("flex w-full items-center gap-2 rounded px-1 py-0.5 hover:bg-muted disabled:opacity-40", off && "opacity-50 line-through")}
                  >
                    <span aria-hidden className="size-3 rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,.4)]" style={{ background: b.color }} />
                    <span className="flex-1 text-left">{b.label}</span>
                    <span className="tabular-nums text-muted-foreground">{count}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="mt-1 flex items-center gap-1 text-muted-foreground"><span aria-hidden className="inline-block size-2.5 rotate-45 rounded-[2px] bg-foreground/70" /> Rombo: con señales de contratación</p>
        </div>

        {/* Controles del mapa */}
        <div className="absolute bottom-8 right-3 z-[1000] flex flex-col gap-1.5">
          {[
            { label: "Acercar", icon: <Plus />, onClick: () => map?.zoomIn() },
            { label: "Alejar", icon: <Minus />, onClick: () => map?.zoomOut() },
            { label: "Ajustar a los resultados", icon: <Maximize />, onClick: fitResults },
            { label: "Mi ubicación", icon: <LocateFixed />, onClick: locate },
            { label: baseLayer === "map" ? "Cambiar a satélite" : "Cambiar a mapa", icon: <Layers />, onClick: () => setBaseLayer(baseLayer === "map" ? "satellite" : "map") },
          ].map((c) => (
            <Button key={c.label} variant="outline" size="icon" aria-label={c.label} title={c.label} className="bg-popover shadow" onClick={c.onClick}>
              {c.icon}
            </Button>
          ))}
        </div>
      </div>

      {/* Detalle: panel lateral en escritorio, hoja inferior en móvil */}
      {selectedId && (
        <div
          className={cn(
            "z-[1100] border-border bg-background shadow-xl",
            "max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:h-[70%] max-md:rounded-t-xl max-md:border-t",
            "md:w-[26rem] md:shrink-0 md:border-l",
          )}
        >
          <MapDetailPanel
            id={selectedId}
            point={selectedPoint}
            tableHref={`/companies?q=${encodeURIComponent(selectedPoint?.name ?? "")}`}
            onClose={() => select(null)}
            onChanged={() => router.refresh()}
          />
        </div>
      )}
    </div>
  )
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}
