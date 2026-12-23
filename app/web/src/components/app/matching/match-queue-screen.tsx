"use client"
// Cola para emparejar: una oferta cada vez, con lo que se le parece y por qué. Decide la persona,
// de una en una: no hay forma de confirmar varias a la vez ni una que no se esté viendo.
import { useEffect, useRef, useState, type RefObject } from "react"
import Link from "next/link"
import { BanIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon, SparklesIcon, TriangleAlertIcon, UploadIcon } from "lucide-react"
import { toast } from "sonner"
import { FilterBar, type FilterValues } from "@/components/ds/data/filter-bar"
import { CheckboxField } from "@/components/ds/forms/fields"
import type { ProductOption } from "@/components/ds/forms/product-picker"
import { ConfidenceBadge } from "@/components/ds/market/confidence-badge"
import { SourceLink } from "@/components/ds/market/source-link"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { BackLink } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { PageHeader } from "@/components/ds/states/page-header"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useApiQuery } from "@/hooks/use-api-query"
import { ApiError, errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { Offer } from "@/lib/api/market-types"
import type { QueueItem, Suggestion } from "@/lib/api/matching-types"
import { cn } from "@/lib/utils"
import { getOffer } from "@/server-actions/market"
import { chooseMatch, confirmMatch, getMatchQueue, refreshSuggestions, rejectMatch } from "@/server-actions/matching"
import { getCatalogSetup } from "@/server-actions/products"
import { CONFIDENCE_LEVEL, cubaDay, plural, priceText } from "../market/market-utils"
import { categoryLabels, marketOptions, measure, modelName } from "../products/products-utils"
import { MatchPicker } from "./match-picker"
import { likeness } from "./matching-utils"

const SEARCH_DELAY_MS = 300
const NO_FILTERS: FilterValues = { q: "", none: "", market: "" }
/** Con estos fallos lo que se ve ya no es lo que hay: se recarga. */
const STALE = ["MATCH_NOT_PENDING", "MATCH_EXISTS"]

type Turn = { item: QueueItem | null; total: number }

async function loadOne(offer: string): Promise<Turn> {
  for (const suggested of ["true", "false"] as const) {
    const { items } = unwrapAction(await getMatchQueue({ offer, suggested, page: 1, pageSize: 1 }))
    if (items[0]) return { item: items[0], total: 1 }
  }
  // Ya no está en la cola: tiene producto, y desde aquí se puede cambiar.
  return { item: { offer: unwrapAction(await getOffer(offer)), suggestions: [] }, total: 1 }
}

async function loadTurn({ q, none, market }: FilterValues, position: number): Promise<Turn> {
  const { items, total } = unwrapAction(await getMatchQueue({ page: position, pageSize: 1, suggested: none ? "false" : "true", ...(q.trim() && { q: q.trim() }), ...(market && { market }) }))
  return { item: items[0] ?? null, total }
}

function OfferCard({ offer, titleRef }: { offer: Offer; titleRef: RefObject<HTMLDivElement | null> }) {
  const facts = [
    ["Vendedor", offer.competitor?.name ?? "Sin competencia asignada"],
    ["Marca que dice", offer.brand],
    ["Referencia", offer.sku],
    ["Condición", offer.condition],
    ["Provincia", offer.province],
    ["Nota", offer.note],
  ].filter((f): f is [string, string] => Boolean(f[1]))
  return (
    <Card>
      <CardHeader>
        <p className="text-xs text-muted-foreground">{offer.kind === "SOLICITUD" ? "Solicitud de compra" : "Oferta"}</p>
        <CardTitle ref={titleRef} role="heading" aria-level={2} tabIndex={-1} className="break-words outline-none">
          {offer.title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-lg font-semibold tabular-nums">{priceText(offer.price, offer.currency)}</span>
          {offer.priceUsd && offer.currency !== "USD" && <span className="text-sm text-muted-foreground tabular-nums">{priceText(offer.priceUsd, "USD")}</span>}
          <ConfidenceBadge level={CONFIDENCE_LEVEL[offer.confidence]} />
          {!offer.available && <Badge variant="outline">Agotada o retirada</Badge>}
        </div>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-sm break-words whitespace-pre-line">{value}</dd>
            </div>
          ))}
        </dl>
        <SourceLink name={offer.channel.name} href={offer.url} date={cubaDay(offer.lastSeenAt)} />
      </CardContent>
    </Card>
  )
}

function Points({ title, items, Icon, className }: { title: string; items: readonly string[]; Icon: typeof CheckIcon; className: string }) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-xs text-muted-foreground">{title}</h4>
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((text) => (
          <li key={text} className="flex items-start gap-1.5">
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", className)} />
            {text}
          </li>
        ))}
      </ul>
    </div>
  )
}

function SuggestionCard({ suggestion: s, index, category, disabled, onConfirm, onReject }: { suggestion: Suggestion; index: number; category: string; disabled: boolean; onConfirm: () => void; onReject: () => void }) {
  const name = modelName(s)
  const qty = measure(s.comparableQty, s.comparableUnit)
  return (
    <Card size="sm" role="group" aria-label={`Sugerencia ${index}: ${name}`}>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium break-words">
            {index}. {name}
          </h3>
          <Badge variant="secondary">Parecido: {likeness(s.confidence)}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {category}
          {qty && ` · ${qty}`}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Points title="Por qué se sugiere" items={s.reasons} Icon={CheckIcon} className="text-emerald-700 dark:text-emerald-300" />
        <Points title="Comprueba antes" items={s.warnings} Icon={TriangleAlertIcon} className="text-amber-700 dark:text-amber-300" />
        <Points title="Ya no se puede confirmar" items={s.blocked} Icon={BanIcon} className="text-destructive" />
        <div className="flex flex-wrap gap-2">
          <Button data-suggestion={index} disabled={disabled || s.blocked.length > 0} onClick={onConfirm} aria-label={`Es este: ${name}`}>
            Es este
          </Button>
          <Button data-suggestion={index} variant="outline" disabled={disabled} onClick={onReject} aria-label={`No es este: ${name}`}>
            No es este
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function MatchQueueScreen({ offerId }: { /** Solo esta oferta, para emparejarla o cambiar su producto. */ offerId?: string }) {
  const { can } = usePermissions()
  const [filters, setFilters] = useState(NO_FILTERS)
  // Lo que se busca de verdad: lo escrito espera un momento.
  const [turn, setTurn] = useState({ filters: NO_FILTERS, position: 1 })
  const [rejected, setRejected] = useState<readonly string[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const [last, setLast] = useState<{ offerId: string; text: string } | null>(null)
  const [acting, setActing] = useState(false)
  const [shortcuts, setShortcuts] = useState(true)
  const busyRef = useRef(false)
  const actedRef = useRef(false)
  const titleRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const queue = useApiQuery(() => (offerId ? loadOne(offerId) : loadTurn(turn.filters, turn.position)), [offerId, turn])
  const canCatalog = can("catalogo.ver")
  const setup = useApiQuery(async () => (canCatalog ? unwrapAction(await getCatalogSetup()) : { markets: [], categories: [] }), [canCatalog])

  const item = queue.data?.item ?? null
  const total = queue.data?.total ?? 0
  const suggestions = item?.suggestions.filter((s) => !rejected.includes(s.id)) ?? []
  const busy = acting || queue.loading
  const shownId = item?.offer.id
  const labels = categoryLabels(setup.data?.categories ?? [])
  const categoryOf = (s: Suggestion) => [setup.data?.markets.find((m) => m.key === s.market)?.name, labels.get(s.categoryPath)].filter(Boolean).join(" › ") || s.categoryPath

  // Con otra oferta delante, el foco va a su título: ni se pierde ni se queda en un botón que confirma.
  useEffect(() => {
    if (actedRef.current) titleRef.current?.focus()
  }, [shownId])

  function go(next: { filters?: FilterValues; position: number }) {
    setRejected([])
    setFailure(null)
    setTurn({ filters: next.filters ?? turn.filters, position: next.position })
  }

  function changeFilters(next: FilterValues) {
    setFilters(next)
    window.clearTimeout(timer.current)
    actedRef.current = false
    if (next.q !== filters.q && next.q) timer.current = window.setTimeout(() => go({ filters: next, position: 1 }), SEARCH_DELAY_MS)
    else go({ filters: next, position: 1 })
  }

  async function reload() {
    await queue.reload()
    setRejected([])
  }

  /** Una decisión cada vez: el segundo clic puede llegar antes de que se bloquee el botón. */
  async function act(run: () => Promise<void>) {
    if (busyRef.current || busy) return
    busyRef.current = true
    actedRef.current = true
    setActing(true)
    setFailure(null)
    try {
      await run()
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || STALE.includes(err.code ?? ""))) {
        toast.error(errorMessage(err))
        await reload()
      } else setFailure(errorMessage(err))
    } finally {
      busyRef.current = false
      setActing(false)
    }
  }

  const matched = (offer: Offer, name: string) => setLast({ offerId: offer.id, text: `«${offer.title}» queda emparejada con ${name}.` })

  const confirm = (offer: Offer, s: Suggestion) =>
    act(async () => {
      unwrapAction(await confirmMatch(s.id))
      matched(offer, modelName(s))
      await reload()
    })

  const reject = (offer: Offer, s: Suggestion) =>
    act(async () => {
      unwrapAction(await rejectMatch(s.id))
      if (suggestions.length > 1) {
        setRejected([...rejected, s.id])
        titleRef.current?.focus()
        return
      }
      setLast({ offerId: offer.id, text: `«${offer.title}» se queda sin sugerencias: puedes elegir su producto a mano.` })
      await reload()
    })

  const choose = (offer: Offer, model: ProductOption) =>
    act(async () => {
      unwrapAction(await chooseMatch(offer.id, model.id, offer.match !== null))
      matched(offer, model.name)
      await reload()
    })

  const refresh = () =>
    act(async () => {
      const { created, removed } = unwrapAction(await refreshSuggestions())
      toast.success(created + removed === 0 ? "No hay sugerencias nuevas" : `${plural(created, "sugerencia nueva", "sugerencias nuevas")}; ${removed} que ya no valían, quitadas`)
      if (offerId || turn.position === 1) await reload()
      else go({ position: 1 })
    })

  function move(step: 1 | -1) {
    if (offerId || busy || busyRef.current || !item) return
    const next = turn.position + step
    if (next < 1) return
    // Sin su mejor sugerencia, la oferta puede bajar en la cola: en su sitio habría otra sin ver.
    if (step === 1 && rejected.length > 0) {
      void act(async () => {
        const now = await loadTurn(turn.filters, turn.position)
        go({ position: now.item?.offer.id === item.offer.id ? next : turn.position })
      })
      return
    }
    actedRef.current = true
    go({ position: next })
  }

  useEffect(() => {
    if (!shortcuts) return
    // Mantener pulsada una tecla no puede ir pasando ofertas sin mirarlas.
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable=true], [role=combobox], [role=listbox], [role=dialog]")) return
      const key = e.key.toLowerCase()
      if (key === "s") move(1)
      else if (key === "a") move(-1)
      else if (/^[1-9]$/.test(key)) document.querySelector<HTMLButtonElement>(`button[data-suggestion="${key}"]:not(:disabled)`)?.focus()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const filtered = Boolean(turn.filters.q.trim() || turn.filters.market)
  const empty = turn.filters.none
    ? "No hay ofertas sin sugerencias."
    : filtered
      ? "No hay ofertas por emparejar con esos filtros."
      : "No queda ninguna oferta con sugerencias por revisar."

  return (
    <div className="flex flex-col gap-4">
      {offerId && <BackLink href="/matching" label="Cola de emparejar" />}
      <PageHeader
        title="Emparejar"
        description="Une cada oferta con tu marca y modelo equivalente para poder comparar precios. Chismoso sugiere; decides tú."
        actions={
          <>
            <Button variant="outline" disabled={busy} onClick={() => void refresh()}>
              <SparklesIcon aria-hidden />
              Buscar sugerencias
            </Button>
            <Link href="/offers/import" className={cn(buttonVariants({ variant: "outline" }))}>
              <UploadIcon aria-hidden />
              Importar precios
            </Link>
          </>
        }
      />
      {!offerId && (
        <FilterBar
          values={filters}
          onChange={changeFilters}
          searchLabel="Buscar oferta, marca o referencia"
          selects={[
            { id: "none", label: "Mostrar", allLabel: "Con sugerencias", options: [{ value: "1", label: "Sin sugerencias" }] },
            ...(setup.data?.markets.length ? [{ id: "market", label: "Tipo", options: marketOptions(setup.data.markets) }] : []),
          ]}
        />
      )}
      <p role="status" className="text-sm empty:hidden">
        {last && (
          <>
            {last.text}{" "}
            {last.offerId !== offerId && (
              <Link href={`/matching?offer=${last.offerId}`} className="underline underline-offset-4">
                Abrir esa oferta
              </Link>
            )}
          </>
        )}
      </p>
      {queue.status === 403 ? (
        <NoPermission />
      ) : queue.error ? (
        <ErrorState description={queue.error} onRetry={() => void queue.reload()} retrying={queue.loading} />
      ) : !queue.data ? (
        <LoadingState rows={8} />
      ) : !item ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-6 text-center text-sm">
          <p>{total > 0 ? `Has llegado al final. ${total === 1 ? "Queda 1 oferta que has saltado" : `Quedan ${total} ofertas que has saltado`}.` : empty}</p>
          {total > 0 ? (
            <Button variant="outline" disabled={busy} onClick={() => go({ position: 1 })}>
              Volver al principio
            </Button>
          ) : (
            !turn.filters.none && <p className="text-muted-foreground">En «Mostrar: sin sugerencias» están las que hay que emparejar a mano.</p>
          )}
        </div>
      ) : (
        <>
          {!offerId && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm tabular-nums">
                Oferta {turn.position} de {total}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <CheckboxField id="match-shortcuts" label="Atajos: 1 a 9 va a una sugerencia, S salta, A vuelve" checked={shortcuts} onCheckedChange={setShortcuts} />
                <Button variant="outline" disabled={busy || turn.position === 1} onClick={() => move(-1)}>
                  <ChevronLeftIcon aria-hidden />
                  Anterior
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => move(1)}>
                  Saltar
                  <ChevronRightIcon aria-hidden />
                </Button>
              </div>
            </div>
          )}
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <div aria-busy={busy} className="grid items-start gap-4 lg:grid-cols-2">
            <OfferCard offer={item.offer} titleRef={titleRef} />
            <section aria-label="Productos parecidos" className="flex min-w-0 flex-col gap-3">
              {item.offer.match ? (
                <p className="text-sm">
                  Ahora está emparejada con <strong className="font-medium">{modelName(item.offer.match)}</strong>.
                </p>
              ) : (
                suggestions.length === 0 && <p className="text-sm text-muted-foreground">No hemos encontrado nada parecido en tus marcas y modelos. Elígela a mano o sáltala.</p>
              )}
              {suggestions.map((s, i) => (
                <SuggestionCard
                  key={s.id}
                  suggestion={s}
                  index={i + 1}
                  category={categoryOf(s)}
                  disabled={busy}
                  onConfirm={() => void confirm(item.offer, s)}
                  onReject={() => void reject(item.offer, s)}
                />
              ))}
              <MatchPicker key={item.offer.id} replacing={item.offer.match !== null} disabled={busy} onChoose={(model) => void choose(item.offer, model)} />
            </section>
          </div>
        </>
      )}
    </div>
  )
}
