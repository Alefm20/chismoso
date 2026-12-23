"use client"
// Alta y corrección de una tasa. Siempre se pregunta cuántos CUP vale 1 unidad de la otra moneda.
import { useState } from "react"
import { PencilIcon, PlusIcon } from "lucide-react"
import { describedBy, Field } from "@/components/ds/forms/field"
import { SelectField, TextField, type Option } from "@/components/ds/forms/fields"
import { FormDialog, required, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Rate } from "@/lib/api/fx-types"
import { addDays } from "@/lib/date"
import { formatDay, formatRate, parseRate, RATE_CURRENCIES } from "@/lib/fx/rates"
import { createRate, updateRate } from "@/server-actions/rates"

function RateField({ from, to, defaultValue, error }: { from: string; to: string; defaultValue?: string; error?: string }) {
  const hint = "Los decimales, con punto o con coma: 420.5"
  return (
    <Field id="rate-value" label={`Cuántos ${to} vale 1 ${from}`} hint={hint} error={error}>
      <InputGroup className="h-9">
        <InputGroupAddon>
          <InputGroupText>1 {from} =</InputGroupText>
        </InputGroupAddon>
        <InputGroupInput
          id="rate-value"
          name="rate"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={defaultValue}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy("rate-value", { error, hint })}
          className="text-right tabular-nums"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>{to}</InputGroupText>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  )
}

const checkRate = (form: FormData): FieldErrors => {
  const { error } = parseRate(text(form, "rate"))
  return error ? { rate: error } : {}
}

function NewRateFields({ series, defaultSeries, today, errors }: { series: readonly Option[]; defaultSeries?: string; today: string; errors: FieldErrors }) {
  const [from, setFrom] = useState<string>(RATE_CURRENCIES[0])
  return (
    <>
      <SelectField id="rate-series" name="seriesKey" label="Serie" hint="De dónde sale la tasa." options={series} defaultValue={defaultSeries} error={errors.seriesKey} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField id="rate-from" name="from" label="Moneda" options={RATE_CURRENCIES.map((c) => ({ value: c, label: c }))} value={from} onValueChange={setFrom} error={errors.from} />
        <TextField id="rate-date" name="date" label="Fecha" type="date" defaultValue={today} max={addDays(today, 1)} error={errors.date} />
      </div>
      <RateField from={from} to="CUP" error={errors.rate} />
    </>
  )
}

export function NewRateDialog({ series, defaultSeries, today, onSaved }: { series: readonly Option[]; defaultSeries?: string; today?: string; onSaved: () => Promise<void> }) {
  return (
    <FormDialog
      title="Nueva tasa"
      description="Una por moneda y día. Si ese día ya tiene, corrígela en la lista."
      successMessage="Tasa guardada"
      trigger={
        <Button disabled={!today}>
          <PlusIcon aria-hidden />
          Nueva tasa
        </Button>
      }
      validate={(form) => ({ ...required(form, ["seriesKey", "from", "date"]), ...checkRate(form) })}
      onSubmit={async (form) => {
        unwrapAction(await createRate({ seriesKey: text(form, "seriesKey"), from: text(form, "from"), date: text(form, "date"), rate: parseRate(text(form, "rate")).rate! }))
        await onSaved()
      }}
    >
      {(errors) => today && <NewRateFields series={series} defaultSeries={defaultSeries} today={today} errors={errors} />}
    </FormDialog>
  )
}

export function EditRateDialog({ rate, seriesName, onSaved }: { rate: Rate; seriesName: string; onSaved: () => Promise<void> }) {
  const day = formatDay(rate.date)
  return (
    <FormDialog
      title="Corregir la tasa"
      description={`${seriesName}, ${day}. El cambio queda anotado en Auditoría.`}
      successMessage="Tasa corregida"
      trigger={
        <Button variant="outline" size="sm" aria-label={`Corregir la tasa de ${rate.from} del ${day}`}>
          <PencilIcon aria-hidden />
          Corregir
        </Button>
      }
      validate={checkRate}
      onSubmit={async (form) => {
        unwrapAction(await updateRate(rate.id, parseRate(text(form, "rate")).rate!))
        await onSaved()
      }}
    >
      {(errors) => <RateField from={rate.from} to={rate.to} defaultValue={formatRate(rate.rate)} error={errors.rate} />}
    </FormDialog>
  )
}
