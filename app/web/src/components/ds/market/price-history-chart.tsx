"use client"
// Cómo cambió un precio, en SVG propio. Lo mismo se puede leer en una frase, recorrer con el
// teclado y ver en una tabla. Los importes son texto decimal: solo se pasan a número para
// colocar los puntos, nunca para enseñarlos.
import { useId, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { TableIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { compareDecimal, formatPrice } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"

/** `date` es un día (AAAA-MM-DD); `price`, un decimal como texto. */
export type PricePoint = { date: string; price: string }

/** Con más puntos se dibuja solo la línea: las marcas se taparían unas a otras. */
const MAX_DOTS = 40

/** Posición de cada punto en tanto por ciento, desde arriba a la izquierda. */
export function chartGeometry(points: readonly PricePoint[]) {
  const best = (sign: 1 | -1) => points.reduce((at, p, i) => (compareDecimal(p.price, points[at].price) === sign ? i : at), 0)
  const [minIndex, maxIndex] = [best(-1), best(1)]
  const place = (value: number, from: number, to: number) => (to === from ? 50 : ((value - from) / (to - from)) * 100)
  const times = points.map((p) => Date.parse(p.date))
  const [low, high] = [Number(points[minIndex].price), Number(points[maxIndex].price)]
  const coords = points.map((p, i) => ({ x: place(times[i], times[0], times[times.length - 1]), y: low === high ? 50 : 100 - place(Number(p.price), low, high) }))
  return { coords, minIndex, maxIndex }
}

export function PriceHistoryChart({
  points: given,
  currency,
  label = "Evolución del precio",
  table,
  defaultTableOpen = false,
}: {
  points: readonly PricePoint[]
  /** La de todos los puntos. */
  currency: string
  label?: string
  /** Tabla con los mismos datos y más columnas; sin ella, la gráfica pinta una con fecha y precio. */
  table?: ReactNode
  defaultTableOpen?: boolean
}) {
  const id = useId()
  const points = [...given].sort((a, b) => a.date.localeCompare(b.date))
  const [picked, setPicked] = useState<number | null>(null)
  const [tableOpen, setTableOpen] = useState(defaultTableOpen)
  if (points.length === 0) return <p className="text-sm text-muted-foreground">Todavía no hay precios que dibujar.</p>

  const lastIndex = points.length - 1
  const at = Math.min(picked ?? lastIndex, lastIndex)
  const { coords, minIndex, maxIndex } = chartGeometry(points)
  const money = (i: number) => formatPrice({ amount: points[i].price, currency })
  const read = (i: number) => `${formatDay(points[i].date)}: ${money(i)}`
  // En escalones: el precio se mantiene hasta que se ve otro.
  const line = coords.map((c, i) => (i === 0 ? `M${c.x},${c.y}` : `H${c.x}V${c.y}`)).join("")

  function onKeyDown(e: KeyboardEvent) {
    const next = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: lastIndex }[e.key]
    if (next === undefined) return
    e.preventDefault()
    setPicked(Math.min(lastIndex, Math.max(0, next)))
  }
  function onPointer(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const x = ((e.clientX - box.left) / box.width) * 100
    setPicked(coords.reduce((best, c, i) => (Math.abs(c.x - x) < Math.abs(coords[best].x - x) ? i : best), 0))
  }

  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <div className="flex gap-2 text-xs text-muted-foreground tabular-nums">
        {minIndex !== maxIndex && (
          <div aria-hidden className="flex shrink-0 flex-col justify-between py-1 text-right">
            <span>{money(maxIndex)}</span>
            <span>{money(minIndex)}</span>
          </div>
        )}
        <div className="min-w-0 flex-1 rounded-lg border px-3 py-4 has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
          <div
            role="slider"
            tabIndex={0}
            aria-label={`${label}: recorre los precios con las flechas`}
            aria-describedby={`${id}-summary`}
            aria-valuemin={1}
            aria-valuemax={points.length}
            aria-valuenow={at + 1}
            aria-valuetext={read(at)}
            onKeyDown={onKeyDown}
            onPointerMove={onPointer}
            onPointerDown={onPointer}
            className="relative h-32 w-full outline-none"
          >
            <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible text-primary">
              <line x1={coords[at].x} x2={coords[at].x} y1={-8} y2={108} vectorEffect="non-scaling-stroke" strokeDasharray="3 3" className="stroke-muted-foreground" />
              <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {coords.map(
              (c, i) =>
                (i === at || points.length <= MAX_DOTS) && (
                  <span
                    key={i}
                    aria-hidden
                    style={{ left: `${c.x}%`, top: `${c.y}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary ${i === at ? "size-3.5 bg-primary" : "size-2.5 bg-background"}`}
                  />
                ),
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-hidden className="text-sm font-medium tabular-nums">
          {read(at)}
        </p>
        <Button type="button" variant="outline" size="sm" aria-expanded={tableOpen} onClick={() => setTableOpen(!tableOpen)}>
          <TableIcon aria-hidden />
          {tableOpen ? "Ocultar la tabla" : "Ver los datos en una tabla"}
        </Button>
      </div>
      <figcaption id={`${id}-summary`} className="text-xs text-muted-foreground tabular-nums">
        {points.length === 1
          ? `Un solo precio: ${money(0)} (${formatDay(points[0].date)}).`
          : `De ${money(0)} (${formatDay(points[0].date)}) a ${money(lastIndex)} (${formatDay(points[lastIndex].date)}). Mínimo: ${money(minIndex)}. Máximo: ${money(maxIndex)}.`}
      </figcaption>
      {tableOpen &&
        (table ?? (
          <Table aria-label={label} density="compact" stickyHeader containerClassName="max-h-72">
            <TableHeader>
              <TableRow>
                <TableHead>Fecha</TableHead>
                <TableHead align="end">Precio</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {points.map((p, i) => (
                <TableRow key={i}>
                  <TableCell>{formatDay(p.date)}</TableCell>
                  <TableCell align="end" className="tabular-nums">
                    {money(i)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ))}
    </figure>
  )
}
