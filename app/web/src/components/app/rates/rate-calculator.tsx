"use client"
// Comprobar una conversión: importe, serie y fecha. La cuenta la hace la API, con la misma
// regla que usa para los precios; aquí solo se enseña.
import { useEffect, useState } from "react"
import { ExchangeRatePicker } from "@/components/ds/forms/exchange-rate-picker"
import { SelectField, type Option } from "@/components/ds/forms/fields"
import { MoneyInput } from "@/components/ds/forms/money-input"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import { CURRENCIES, formatMoney, type Money } from "@/lib/format/money"
import { rateDecimals } from "@/lib/fx/rates"
import { convertAmount } from "@/server-actions/rates"

const TYPING_MS = 300

export function RateCalculator({ series, defaultSeries, today }: { series: readonly Option[]; defaultSeries?: string; today: string }) {
  const [money, setMoney] = useState<Money | null>({ amount: "100", currency: "USD" })
  const [to, setTo] = useState("CUP")
  const [choice, setChoice] = useState({ seriesKey: defaultSeries ?? "", date: today })
  const ready = money !== null && choice.seriesKey !== "" && choice.date !== ""
  const wanted = ready ? JSON.stringify({ amount: money.amount, from: money.currency, to, date: choice.date, series: choice.seriesKey }) : ""

  const [asked, setAsked] = useState(wanted)
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(wanted), TYPING_MS)
    return () => window.clearTimeout(timer)
  }, [wanted])
  const result = useApiQuery(async () => (asked ? { asked, ...unwrapAction(await convertAmount(JSON.parse(asked))) } : null), [asked])

  // Un resultado de lo que había escrito antes no se enseña.
  const settled = wanted !== "" && asked === wanted && !result.loading
  const done = settled && !result.error && result.data?.asked === wanted ? result.data : null
  const decimals = done ? rateDecimals(done.amount) : 2
  return (
    <InfoCard title="Probar una conversión" description="Mira cuánto sale y con qué tasa. No guarda nada.">
      <div className="flex max-w-xl flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <MoneyInput label="Importe" defaultValue={money} onChange={setMoney} />
          <SelectField id="calc-to" label="Pasar a" options={CURRENCIES.map((c) => ({ value: c, label: c }))} value={to} onValueChange={setTo} />
        </div>
        <ExchangeRatePicker
          series={series}
          value={choice}
          onChange={setChoice}
          today={today}
          rate={done && money && money.currency !== to ? { from: money.currency, to, rate: done.rate, date: done.rateDate } : undefined}
        />
        <output aria-live="polite" className="text-sm">
          {!ready ? (
            <span className="text-muted-foreground">Escribe el importe y elige la serie y la fecha.</span>
          ) : done ? (
            <>
              <strong className="text-lg tabular-nums">{formatMoney({ amount: done.amount, currency: to }, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</strong>
              {done.inverse && <span className="block text-xs text-muted-foreground">Calculado al revés, a partir de la tasa guardada.</span>}
            </>
          ) : settled && result.error ? (
            <span className="text-destructive">{result.error}</span>
          ) : (
            <span className="text-muted-foreground">Calculando…</span>
          )}
        </output>
      </div>
    </InfoCard>
  )
}
