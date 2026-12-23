// Con qué tasa se convierte hoy para un fin, o por qué no se puede.
import { TriangleAlertIcon } from "lucide-react"
import { AppliedRate } from "@/components/ds/data/applied-rate"
import type { RateSeries, RateUsageItem } from "@/lib/api/fx-types"

/** Falta algo para poder convertir con este fin; null si está listo. */
export function usageProblem({ seriesKey, current }: RateUsageItem, series: readonly RateSeries[]): string | null {
  if (!seriesKey) return "Sin elegir"
  if (!series.some((s) => s.key === seriesKey)) return "Esta serie ya no se usa: elige otra."
  return current ? null : "Esta serie no tiene ninguna tasa del USD: carga una para poder convertir."
}

export function UsageStatus({ item, series, today }: { item: RateUsageItem; series: readonly RateSeries[]; today: string }) {
  const problem = usageProblem(item, series)
  if (problem || !item.current) {
    return (
      <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300">
        <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        {problem}
      </p>
    )
  }
  return <AppliedRate from="USD" to="CUP" rate={item.current.rate} date={item.current.date} today={today} />
}
