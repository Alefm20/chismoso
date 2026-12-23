"use client"
// Nuestro precio frente a lo que piden los demás por la misma marca y modelo.
import { ProductPicker, type ProductOption } from "@/components/ds/forms/product-picker"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { Badge } from "@/components/ui/badge"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { StudyPosition } from "@/lib/api/study-types"
import { formatDay } from "@/lib/fx/rates"
import { listModels } from "@/server-actions/products"
import { getMostOffered, getStudyPosition } from "@/server-actions/study"
import { excludedReasons, plural, unitText } from "@/components/app/market/market-utils"
import { NotEnough, OfferedNote, StudyQuery } from "./study-parts"
import { offersText, percentText, positionScale, productName, tooFewText, usd, type StudyFilter } from "./study-utils"

type Own = StudyPosition["own"][number]
const POSITION_LABEL = { POR_DEBAJO: "Por debajo", EN_LINEA: "En línea", POR_ENCIMA: "Por encima" } as const
const andList = new Intl.ListFormat("es", { type: "conjunction" })

function RangeChart({ data }: { data: StudyPosition }) {
  const scale = positionScale(data)
  if (!scale) return null
  return (
    // Lo mismo está escrito debajo, cifra a cifra: el dibujo no añade nada para quien no lo ve.
    <div aria-hidden className="flex flex-col gap-3">
      <div className="relative mx-2 h-8">
        <div className="absolute inset-x-0 top-1/2 h-px bg-border" />
        <div className="absolute top-1/2 h-2.5 min-w-1 -translate-y-1/2 rounded-sm bg-muted-foreground/50 forced-colors:bg-[GrayText]" style={{ left: `${scale.min}%`, width: `${scale.max - scale.min}%` }} />
        <div className="absolute top-1/2 h-6 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-foreground forced-colors:bg-[CanvasText]" style={{ left: `${scale.median}%` }} />
        {scale.own.map((o) => (
          <span key={o.id} className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card forced-colors:bg-[Highlight]" style={{ left: `${o.at}%` }} />
        ))}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{usd(scale.low)}</span>
        <span>{usd(scale.high)}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-4 rounded-sm bg-muted-foreground/50" />
          Del mínimo al máximo ofertado
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3.5 w-0.5 bg-foreground" />
          Mediana
        </span>
        {scale.own.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-primary" />
            Nuestro precio
          </span>
        )}
      </div>
    </div>
  )
}

function ownText(own: Own, offers: number): string {
  if (own.priceUsd === null) return "No hay un precio único en USD: la tienda da un rango o falta la tasa."
  if (own.position === null || own.diffPct === null) return "No se puede comparar: faltan ofertas."
  const diff = own.diffPct === 0 ? "Igual que la mediana" : `Un ${percentText(own.diffPct)} ${own.diffPct > 0 ? "más" : "menos"} que la mediana`
  return own.cheaperOffers === null ? `${diff}.` : `${diff}. ${own.cheaperOffers} de ${offersText(offers)} ${own.cheaperOffers === 1 ? "pide" : "piden"} menos.`
}

function OwnPrices({ data }: { data: StudyPosition }) {
  if (data.ownHidden) return <p className="text-sm text-muted-foreground">Para ver nuestros precios hace falta el permiso para ver la tienda.</p>
  if (data.own.length === 0) return <p className="text-sm text-muted-foreground">Ningún producto de nuestra tienda está unido a esta marca y modelo, o todavía no se ha leído su precio.</p>
  return (
    <ul className="flex flex-col divide-y">
      {data.own.map((o) => (
        <li key={o.storeProductId} className="flex flex-col gap-1 py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="min-w-0 font-medium wrap-break-word">
              {o.name}
              {o.sku && <span className="font-normal text-muted-foreground"> · {o.sku}</span>}
            </span>
            <span className="inline-flex items-center gap-2 tabular-nums">
              {o.priceUsd && usd(o.priceUsd)}
              {o.position && <Badge variant="outline">{POSITION_LABEL[o.position]}</Badge>}
            </span>
          </div>
          <p className="text-muted-foreground">{ownText(o, data.market.offers)}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {o.priceUnit && `${unitText(o.priceUnit, data.market.unit)}. `}Precio de la tienda del {formatDay(o.day)}.{o.available === false && " No está disponible."}
          </p>
        </li>
      ))}
    </ul>
  )
}

function Position({ data }: { data: StudyPosition }) {
  const { market } = data
  const { total, reasons } = excludedReasons(market.excluded)
  const figures = [
    { label: "Mínimo ofertado", value: market.min, unit: market.minUnit },
    { label: "Mediana ofertada", value: market.median, unit: market.medianUnit },
    { label: "Máximo ofertado", value: market.max, unit: market.maxUnit },
  ]
  return (
    <>
      <InfoCard title={productName(data.product)} description={`${data.product.market.name} · ${data.product.category.name}`}>
        {market.status !== "OK" ? (
          <NotEnough>{tooFewText(market.offers, data.minOffers)} para dar un mínimo, una mediana y un máximo.</NotEnough>
        ) : (
          <>
            <RangeChart data={data} />
            <dl className="grid gap-4 sm:grid-cols-3">
              {figures.map((f) => (
                <div key={f.label} className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted-foreground">{f.label}</dt>
                  <dd className="text-xl font-semibold tabular-nums">{f.value ? usd(f.value) : "—"}</dd>
                  {f.unit && <dd className="text-xs text-muted-foreground tabular-nums">{unitText(f.unit, market.unit)}</dd>}
                </div>
              ))}
            </dl>
          </>
        )}
        <OfferedNote offers={market.offers} day={data.day} from={market.from} to={market.to}>
          {total > 0 && `${plural(total, "anuncio quedó fuera", "anuncios quedaron fuera")}: ${andList.format(reasons)}.`}
        </OfferedNote>
      </InfoCard>
      <InfoCard title="Nuestro precio" description={`«En línea» es hasta un ${data.inLinePct} % por encima o por debajo de la mediana ofertada.`}>
        <OwnPrices data={data} />
      </InfoCard>
    </>
  )
}

export function PositionPanel({ filter, productId, onChange }: { filter: StudyFilter; productId: string | null; onChange: (productId: string | null) => void }) {
  const { can } = usePermissions()
  const query = useApiQuery(async () => (productId ? unwrapAction(await getStudyPosition(productId)) : null), [productId])
  // Mientras llega el nuevo no se enseña el anterior: sería el precio de otro producto.
  const data = query.data?.product.id === productId ? query.data : undefined

  // Al abrir, lo más ofertado. Al escribir, todo el catálogo si se puede ver.
  async function search(text: string): Promise<ProductOption[]> {
    if (text && can("catalogo.ver")) {
      const { items } = unwrapAction(await listModels({ q: text, pageSize: 20 }))
      return items.map((m) => ({ id: m.id, name: productName(m) }))
    }
    const { items } = unwrapAction(await getMostOffered({ ...filter, limit: 100 }))
    const wanted = text.toLocaleLowerCase("es")
    return items
      .filter((i) => productName(i.product).toLocaleLowerCase("es").includes(wanted))
      .slice(0, 20)
      .map((i) => ({ id: i.product.id, name: productName(i.product), detail: offersText(i.offers) }))
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ProductPicker
        id="position-product"
        label="Marca y modelo"
        placeholder="Elige una marca y modelo"
        value={productId ? { id: productId, name: data ? productName(data.product) : "La elegida" } : null}
        onChange={(p) => onChange(p?.id ?? null)}
        search={search}
        className="sm:max-w-md"
      />
      {!productId ? (
        <NotEnough title="Elige un producto">Verás entre qué precios se oferta y dónde queda el nuestro.</NotEnough>
      ) : (
        <StudyQuery query={{ ...query, data: data ?? undefined }} label="la comparación">
          {(loaded) => <Position data={loaded} />}
        </StudyQuery>
      )}
    </div>
  )
}
