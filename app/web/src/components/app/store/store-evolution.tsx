"use client"
// Cómo han cambiado el precio, las existencias y los vendidos de un producto de TioDomin.
import { useState } from "react"
import { plural } from "@/components/app/market/market-utils"
import { SelectField } from "@/components/ds/forms/fields"
import { PriceHistoryChart } from "@/components/ds/market/price-history-chart"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { StorePhoto } from "@/lib/api/store-types"
import { formatDay } from "@/lib/fx/rates"
import { getStoreHistory } from "@/server-actions/store"
import { paidText, soldText, stockText, storeChart, warningTexts } from "./store-labels"

const PERIODS = [
  { value: "30", label: "Últimos 30 días" },
  { value: "90", label: "Últimos 90 días" },
  { value: "365", label: "Último año" },
]

function DaysTable({ photos }: { photos: readonly StorePhoto[] }) {
  return (
    <Table aria-label="Día a día" density="compact" stickyHeader containerClassName="max-h-72">
      <TableHeader>
        <TableRow>
          <TableHead>Día</TableHead>
          <TableHead align="end">Precio</TableHead>
          <TableHead align="end">Existencias</TableHead>
          <TableHead align="end">Vendidos ese día</TableHead>
          <TableHead>Avisos</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {[...photos].reverse().map((p) => (
          <TableRow key={p.day}>
            <TableCell>{formatDay(p.day)}</TableCell>
            <TableCell align="end" className="tabular-nums">{paidText(p)}</TableCell>
            <TableCell align="end" className="tabular-nums">{stockText(p)}</TableCell>
            <TableCell align="end" className="tabular-nums">{soldText(p)}</TableCell>
            <TableCell className="min-w-56 whitespace-normal">{warningTexts(p.warnings).join(" ") || "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

export function StoreEvolution({ id }: { id: string }) {
  const [days, setDays] = useState("30")
  const history = useApiQuery(async () => unwrapAction(await getStoreHistory(id, Number(days))), [id, days])
  const photos = history.data?.photos ?? []
  const chart = storeChart(photos)
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SelectField id={`period-${id}`} label="Periodo" options={PERIODS} value={days} onValueChange={setDays} className="w-full sm:w-56" />
      {history.error ? (
        <ErrorState description={history.error} onRetry={() => void history.reload()} retrying={history.loading} />
      ) : !history.data ? (
        <LoadingState rows={3} label="Cargando la evolución" />
      ) : photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">No se leyó ningún día de este periodo. Prueba con uno más largo.</p>
      ) : (
        <>
          {/* Sin ningún precio la gráfica no enseña su tabla: las existencias se ven igual. */}
          <PriceHistoryChart points={chart.points} currency={chart.currency} label="Nuestro precio en TioDomin" table={<DaysTable photos={photos} />} />
          {chart.points.length === 0 && <DaysTable photos={photos} />}
          <p className="text-xs text-muted-foreground">
            Leído desde el {formatDay(photos[0].day)}, {plural(photos.length, "día", "días")} en este periodo.
            {chart.ranged && " Los días con varios precios se dibuja el más bajo."}
            {chart.omitted > 0 && chart.points.length > 0 && ` ${plural(chart.omitted, "día no sale", "días no salen")} en la gráfica por no tener precio.`}
          </p>
        </>
      )}
    </div>
  )
}
