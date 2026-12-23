"use client"
// Campos de formulario no controlados (leídos con FormData): Field +
// la primitiva de ui correspondiente, con aria enlazado. Evitan repetir el
// mismo envoltorio en cada formulario.
import type { ComponentProps } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { describedBy, Field } from "./field"

export type Option = { value: string; label: string }

type Common = { id: string; label: string; error?: string; hint?: string; className?: string }

export function TextField({ id, label, error, hint, className, ...props }: Common & ComponentProps<typeof Input>) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={className}>
      <Input id={id} aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(id, { error, hint })} {...props} />
    </Field>
  )
}

export function TextAreaField({ id, label, error, hint, className, ...props }: Common & ComponentProps<typeof Textarea>) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={className}>
      <Textarea id={id} aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(id, { error, hint })} {...props} />
    </Field>
  )
}

/**
 * Desplegable. Con `name` viaja en FormData; con `value` y `onValueChange` lo lleva la
 * pantalla. Sin opciones muestra `emptyLabel`.
 */
export function SelectField({
  id,
  label,
  name,
  options,
  defaultValue,
  value,
  onValueChange,
  disabled,
  placeholder = "Elige…",
  emptyLabel = "Sin opciones todavía",
  error,
  hint,
  className,
}: Common & {
  name?: string
  options: readonly Option[]
  defaultValue?: string
  /** Valor actual; null si no hay ninguno elegido. */
  value?: string | null
  onValueChange?: (value: string) => void
  disabled?: boolean
  placeholder?: string
  emptyLabel?: string
}) {
  return (
    <Field id={id} label={label} error={error} hint={hint} className={cn("min-w-0", className)}>
      <Select
        items={[...options]}
        name={name}
        disabled={disabled}
        {...(value === undefined ? { defaultValue: defaultValue ?? null } : { value })}
        onValueChange={(next) => next && onValueChange?.(next)}
      >
        <SelectTrigger id={id} className="w-full" aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(id, { error, hint })}>
          <SelectValue placeholder={options.length === 0 ? emptyLabel : placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

export function SwitchField({ id, label, name, hint, defaultChecked }: { id: string; label: string; name: string; hint?: string; defaultChecked?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} name={name} defaultChecked={defaultChecked} aria-describedby={hint ? `${id}-hint` : undefined} />
    </div>
  )
}

/** Casilla. Con `name` viaja en FormData; con `checked` y `onCheckedChange` la lleva la pantalla. */
export function CheckboxField({
  id,
  label,
  name,
  defaultChecked,
  checked,
  onCheckedChange,
}: {
  id: string
  label: string
  name?: string
  defaultChecked?: boolean
  checked?: boolean
  onCheckedChange?: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} name={name} {...(checked === undefined ? { defaultChecked } : { checked })} onCheckedChange={(next) => onCheckedChange?.(next === true)} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  )
}
