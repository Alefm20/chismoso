"use client"
// Rango de fechas con dos campos nativos (teclado y lectores de pantalla
// sin trabajo extra). Las fechas son "YYYY-MM-DD"; se valida desde ≤ hasta.

import { useId } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export type DateRangeValue = { from: string; to: string }

export function isValidRange({ from, to }: DateRangeValue) {
  return !from || !to || from <= to
}

export function DateRange({
  label = "Periodo",
  value,
  onChange,
  disabled,
}: {
  label?: string
  value: DateRangeValue
  onChange: (value: DateRangeValue) => void
  disabled?: boolean
}) {
  const id = useId()
  const invalid = !isValidRange(value)
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`${id}-from`} className="sr-only">Desde</Label>
        <Input
          id={`${id}-from`}
          type="date"
          value={value.from}
          max={value.to || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(e) => onChange({ ...value, from: e.target.value })}
          className="h-9 w-40"
        />
        <span aria-hidden className="text-muted-foreground">–</span>
        <Label htmlFor={`${id}-to`} className="sr-only">Hasta</Label>
        <Input
          id={`${id}-to`}
          type="date"
          value={value.to}
          min={value.from || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
          className="h-9 w-40"
        />
      </div>
      {invalid && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          La fecha inicial no puede ser posterior a la final.
        </p>
      )}
    </fieldset>
  )
}
