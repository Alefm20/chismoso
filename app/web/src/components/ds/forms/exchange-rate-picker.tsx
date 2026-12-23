"use client"
// Elige la serie de tasas y la fecha, y enseña la tasa que se aplica ese día con su propia fecha.
import { useId } from "react"
import { AppliedRate } from "@/components/ds/data/applied-rate"
import { SelectField, TextField, type Option } from "./fields"

export type ExchangeRateChoice = { seriesKey: string; date: string }

export function ExchangeRatePicker({
  series,
  value,
  onChange,
  rate,
  today,
  disabled,
}: {
  series: readonly Option[]
  value: ExchangeRateChoice
  onChange: (value: ExchangeRateChoice) => void
  /** Tasa vigente ese día; null si no hay ninguna; undefined si aún no se sabe. */
  rate?: { from: string; to: string; rate: string; date: string } | null
  /** Hoy en la zona de la empresa: la última fecha que se puede elegir. */
  today: string
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField id={`${id}-serie`} label="Serie" options={series} value={value.seriesKey} disabled={disabled} onValueChange={(seriesKey) => onChange({ ...value, seriesKey })} />
        <TextField id={`${id}-fecha`} label="Fecha" type="date" max={today} value={value.date} disabled={disabled} onChange={(e) => onChange({ ...value, date: e.target.value })} />
      </div>
      <div aria-live="polite" className="text-sm">
        {rate === null ? <p className="text-muted-foreground">No hay tasa para esa fecha ni para antes.</p> : rate && <AppliedRate {...rate} today={value.date || today} />}
      </div>
    </div>
  )
}
