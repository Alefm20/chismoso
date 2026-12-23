"use client"
// Estudio de mercado: qué se oferta más, quién lo oferta y hacia dónde va el precio. Filtros,
// pestaña y producto van en la dirección, así que se puede enlazar.
import { useMemo } from "react"
import { FilterBar, type FilterOption } from "@/components/ds/data/filter-bar"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { PageHeader } from "@/components/ds/states/page-header"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useApiQuery } from "@/hooks/use-api-query"
import { useUrlState, type UrlSchema } from "@/hooks/use-url-state"
import { unwrapAction } from "@/lib/api/api-errors"
import type { StudyOverview } from "@/lib/api/study-types"
import { formatDay } from "@/lib/fx/rates"
import { getStudyOverview } from "@/server-actions/study"
import { excludedReasons, plural } from "@/components/app/market/market-utils"
import { CategoriesCard, MostOfferedPanel } from "./most-offered"
import { PositionPanel } from "./position-panel"
import { ReportsList } from "./reports-list"
import { SharePanel } from "./share-panel"
import { NotEnough, OfferedNote, StudyQuery } from "./study-parts"
import { offersText, type StudyFilter } from "./study-utils"
import { TrendsPanel } from "./trends-panel"

const TABS = [
  { id: "ofertado", label: "Lo más ofertado" },
  { id: "tendencias", label: "Tendencias" },
  { id: "reparto", label: "Quién oferta" },
  { id: "posicion", label: "Nuestro precio" },
  { id: "informes", label: "Informes" },
] as const
type TabId = (typeof TABS)[number]["id"]

type UrlFields = { tab: TabId; market: string; category: string; period: string; product: string }
const text = { default: "", parse: (raw: string) => raw || undefined }
const URL_FIELDS: UrlSchema<UrlFields> = {
  tab: { default: "ofertado", parse: (raw: string) => TABS.find((t) => t.id === raw)?.id },
  market: text,
  category: text,
  period: { default: "", parse: (raw: string) => (raw === "7" ? raw : undefined) },
  product: text,
}
const andList = new Intl.ListFormat("es", { type: "conjunction" })

/** Las opciones salen de lo que hay ofertado, más lo ya elegido aunque hoy no tenga ofertas. */
function filterOptions(all: StudyOverview | undefined, shown: StudyOverview | undefined, market: string) {
  const markets = new Map<string, FilterOption>()
  const categories = new Map<string, FilterOption>()
  const addMarket = (m: { key: string; name: string }) => markets.set(m.key, { value: m.key, label: m.name })
  const addCategory = (c: { id: string; name: string }, m: { key: string; name: string }) => (!market || m.key === market) && categories.set(c.id, { value: c.id, label: c.name, group: m.name })
  all?.markets.forEach(addMarket)
  all?.categories.forEach((c) => addCategory(c, c.market))
  if (shown?.market) {
    addMarket(shown.market)
    if (shown.category) addCategory(shown.category, shown.market)
  }
  return { markets: [...markets.values()], categories: [...categories.values()] }
}

function Overview({ data }: { data: StudyOverview }) {
  const { total, reasons } = excludedReasons(data.excluded)
  const figures = [
    { label: "Ofertas", value: data.offers },
    { label: "Vendedores", value: data.sellers },
    { label: "Competencias", value: data.competitors },
    { label: "Productos distintos", value: data.products },
  ]
  return (
    <InfoCard title="Lo que hay ofertado ahora">
      {data.offers === 0 ? (
        <NotEnough title="No hay ofertas que contar">{total > 0 ? `Hay ${plural(total, "anuncio", "anuncios")}, pero no cuentan: ${andList.format(reasons)}.` : "Con estos filtros no hay ninguna oferta."}</NotEnough>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {figures.map((f) => (
              <div key={f.label} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd className="text-xl font-semibold tabular-nums">{f.value}</dd>
              </div>
            ))}
          </dl>
          <OfferedNote offers={data.offers} day={data.day} from={data.from} to={data.to} rates={data.rates}>
            {total > 0 && `${plural(total, "anuncio quedó fuera", "anuncios quedaron fuera")}: ${andList.format(reasons)}.`}
          </OfferedNote>
          <p className="text-xs text-muted-foreground">Fuentes: {andList.format(data.sources.map((s) => `${s.name} (${offersText(s.offers)}, hasta el ${formatDay(s.lastSeenOn)})`))}.</p>
        </>
      )}
    </InfoCard>
  )
}

export function StudyScreen() {
  const [{ tab, market, category, period, product }, setUrl] = useUrlState(URL_FIELDS)
  const filter = useMemo<StudyFilter>(() => ({ ...(market && { market }), ...(category && { category }) }), [market, category])
  const filtered = Boolean(market || category)

  const all = useApiQuery(async () => unwrapAction(await getStudyOverview({})), [])
  const narrowed = useApiQuery(async () => (filtered ? unwrapAction(await getStudyOverview(filter)) : null), [market, category])
  const shown = filtered ? { ...narrowed, data: narrowed.data ?? undefined } : all
  const options = useMemo(() => filterOptions(all.data, narrowed.data ?? undefined, market), [all.data, narrowed.data, market])

  // Cada filtro sale solo donde cambia algo.
  const selects = [
    ...(tab === "posicion" ? [] : [{ id: "market", label: "Tipo", options: options.markets, clears: ["category"] }]),
    ...(tab === "posicion" || tab === "informes" ? [] : [{ id: "category", label: "Categoría", allLabel: "Todas", options: options.categories }]),
    ...(tab === "tendencias" ? [{ id: "period", label: "Periodo", allLabel: "Últimos 30 días", options: [{ value: "7", label: "Últimos 7 días" }] }] : []),
  ]
  const overview = tab !== "posicion" && tab !== "informes"

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title="Estudio de mercado" description="Qué se oferta más, quién lo oferta y hacia dónde va el precio. Mide anuncios y precios ofertados." />
      <Tabs value={tab} onValueChange={(next) => setUrl({ tab: next as TabId })}>
        <div className="max-w-full overflow-x-auto pb-1">
          <TabsList aria-label="Secciones del estudio de mercado">
            {TABS.map((t) => (
              <TabsTrigger key={t.id} value={t.id}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <div className="flex min-w-0 flex-col gap-4 pt-2">
          {selects.length > 0 && <FilterBar values={{ q: "", market, category, period }} selects={selects} onChange={(v) => setUrl({ market: v.market, category: v.category, period: v.period })} />}
          {overview && (
            <StudyQuery query={shown} label="el resumen">
              {(data) => <Overview data={data} />}
            </StudyQuery>
          )}
          <TabsContent value="ofertado" className="flex min-w-0 flex-col gap-4">
            <MostOfferedPanel filter={filter} onOpenProduct={(id) => setUrl({ tab: "posicion", product: id })} />
            {shown.data && !shown.error && <CategoriesCard data={shown.data} />}
          </TabsContent>
          <TabsContent value="tendencias">
            <TrendsPanel filter={filter} period={period === "7" ? 7 : 30} />
          </TabsContent>
          <TabsContent value="reparto">
            <SharePanel filter={filter} />
          </TabsContent>
          <TabsContent value="posicion">
            <PositionPanel filter={filter} productId={product || null} onChange={(id) => setUrl({ product: id ?? "" })} />
          </TabsContent>
          <TabsContent value="informes">
            <ReportsList key={market} market={market || undefined} />
          </TabsContent>
        </div>
      </Tabs>
    </div>
  )
}
