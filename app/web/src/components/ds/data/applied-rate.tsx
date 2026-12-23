// Una tasa como la lee una persona («1 USD = 420.00 CUP»), con su fecha y el aviso si es antigua.
import { Badge } from "@/components/ui/badge"
import { ageInDays, formatDay, formatRate, isStale } from "@/lib/fx/rates"

export function AppliedRate({
  from,
  to,
  rate,
  date,
  today,
}: {
  from: string
  to: string
  rate: string
  /** Día de la tasa (AAAA-MM-DD). */
  date: string
  /** Día para el que se usa: hoy, o la fecha del precio que se convierte. */
  today: string
}) {
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="font-medium tabular-nums">
        1 {from} = {formatRate(rate)} {to}
      </span>
      <span className="text-xs text-muted-foreground">Del {formatDay(date)}</span>
      {isStale(date, today) && (
        <Badge variant="outline" className="border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-300">
          Antigua: hace {ageInDays(date, today)} días
        </Badge>
      )}
    </span>
  )
}
