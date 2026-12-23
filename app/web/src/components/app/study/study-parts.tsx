"use client"
// Piezas comunes del estudio: estados de una consulta, el pie obligatorio de cada gráfico y las barras.
import type { ReactNode } from "react"
import { ChartNoAxesColumnIcon } from "lucide-react"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Badge } from "@/components/ui/badge"
import { EmptyState } from "@/components/ui/empty-state"
import type { ApiQuery } from "@/hooks/use-api-query"
import type { StudyOverview } from "@/lib/api/study-types"
import { formatDay } from "@/lib/fx/rates"
import { cn } from "@/lib/utils"
import { offersText, percentText, ratesText, seenText } from "./study-utils"

/** Carga, fallo, sin permiso o el contenido. Al cambiar un filtro, lo anterior se atenúa hasta que llega lo nuevo. */
export function StudyQuery<T>({ query, label, children }: { query: ApiQuery<T>; /** Qué se carga: «las tendencias». */ label: string; children: (data: T) => ReactNode }) {
  if (query.status === 403) return <NoPermission />
  if (query.error) return <ErrorState title={`No se pudo cargar ${label}`} description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
  if (query.data === undefined) return <LoadingState rows={6} label={`Cargando ${label}`} />
  return (
    <div aria-busy={query.loading || undefined} className={cn("flex min-w-0 flex-col gap-4", query.loading && "opacity-60")}>
      {children(query.data)}
    </div>
  )
}

/** Pie de cada gráfico: qué mide, con cuántas ofertas y de qué fecha. */
export function OfferedNote({ offers, day, from = null, to = null, rates = null, children }: { offers: number; /** Día del cálculo. */ day: string; from?: string | null; to?: string | null; rates?: StudyOverview["rates"]; children?: ReactNode }) {
  const seen = seenText({ from, to })
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <Badge variant="outline">Ofertado</Badge>
      <span>
        {offersText(offers)}
        {seen && `, ${seen}`}. Calculado el {formatDay(day)}.{rates && ` ${ratesText(rates)}`}{children && <> {children}</>}
      </span>
    </p>
  )
}

export function NotEnough({ title = "Datos insuficientes", children }: { title?: string; children: ReactNode }) {
  return <EmptyState icon={<ChartNoAxesColumnIcon />} title={title} description={children} />
}

export type OfferBar = { id: string; name: ReactNode; offers: number; pct: number; detail?: ReactNode; /** Lo que no es una sola cosa («Otras», «Sin identificar»). */ muted?: boolean }

/**
 * Barras por número de ofertas. Cada una lleva escrito su valor: el dibujo es un apoyo y el
 * lector de pantalla lee la lista. La más larga ocupa todo el ancho.
 */
export function OfferBars({ label, bars }: { label: string; bars: readonly OfferBar[] }) {
  const top = Math.max(1, ...bars.map((b) => b.offers))
  return (
    <ol aria-label={label} className="flex flex-col gap-3">
      {bars.map((b) => (
        <li key={b.id} className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
            <span className="min-w-0 font-medium wrap-break-word">{b.name}</span>
            <span className="tabular-nums">
              {offersText(b.offers)} <span className="text-muted-foreground">· {percentText(b.pct)}</span>
            </span>
          </div>
          <div aria-hidden className="h-2.5 forced-colors:border">
            <div className={cn("h-full rounded-r-sm forced-colors:bg-[CanvasText]", b.muted ? "bg-muted-foreground" : "bg-primary")} style={{ width: `${(b.offers / top) * 100}%` }} />
          </div>
          {b.detail && <div className="text-xs text-muted-foreground tabular-nums">{b.detail}</div>}
        </li>
      ))}
    </ol>
  )
}
