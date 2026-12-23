"use client"
// Importe con su moneda. Siempre es texto decimal ({ amount: "1234.56", currency: "USD" });
// lo ambiguo («1.234») no se adivina: se explica cómo escribirlo.
import { useId, useState } from "react"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { decimalProblemText } from "@/lib/format/decimal"
import { CURRENCIES, currencyDigits, formatAmount, parseMoney, type Money } from "@/lib/format/money"
import { describedBy, Field } from "./field"

export type MoneyReading = { money: Money | null; error: string | null }

function read(text: string, currency: string, currencies?: readonly string[]): MoneyReading {
  if (text.trim() === "") return { money: null, error: null }
  const { money, problem } = parseMoney(text, currency)
  if (!money) return { money: null, error: decimalProblemText(problem, text, currencyDigits(currency)) }
  if (currencies && !currencies.includes(money.currency)) return { money: null, error: `Aquí no se puede usar la moneda ${money.currency}.` }
  return { money, error: null }
}

/**
 * Lee de un formulario el MoneyInput con ese `name`. Vacío da { money: null, error: null };
 * mal escrito trae `error`: hay que enseñarlo y no guardar, o el importe se perdería.
 */
export const readMoney = (form: FormData, name: string): MoneyReading => read(String(form.get(name) ?? ""), String(form.get(`${name}Currency`) ?? ""))

export function MoneyInput({
  label,
  name,
  defaultValue,
  defaultCurrency = "CUP",
  currencies = CURRENCIES,
  onChange,
  hint,
  error: externalError,
  disabled,
  className,
  id: idProp,
}: {
  label: string
  /** En un formulario: viajan `name` y `<name>Currency`, y se leen con readMoney. */
  name?: string
  /** Importe inicial. Para cambiarlo desde fuera, cambia también `key`. */
  defaultValue?: Money | null
  defaultCurrency?: string
  /** Con una sola, no se puede elegir. */
  currencies?: readonly string[]
  /** El importe, o null con su motivo; vacío es null sin motivo. */
  onChange?: (money: Money | null, error: string | null) => void
  hint?: string
  error?: string
  disabled?: boolean
  className?: string
  id?: string
}) {
  const autoId = useId()
  const id = idProp ?? autoId
  const [text, setText] = useState(() => (defaultValue ? formatAmount(defaultValue.amount, currencyDigits(defaultValue.currency), 8) : ""))
  const [currency, setCurrency] = useState(defaultValue?.currency ?? defaultCurrency)
  // A medio escribir casi todo parece un error: se dice al salir del campo.
  const [left, setLeft] = useState(false)
  const error = externalError ?? (left ? (read(text, currency, currencies).error ?? undefined) : undefined)

  function change(nextText: string, nextCurrency: string) {
    const { money, error } = read(nextText, nextCurrency, currencies)
    // «1234,56 USD» también elige la moneda.
    const pasted = money !== null && /[A-Za-z]/.test(nextText)
    setText(pasted ? nextText.replace(/[A-Za-z]/g, "").trim() : nextText)
    setCurrency(pasted ? money.currency : nextCurrency)
    onChange?.(money, error)
  }

  return (
    <Field id={id} label={label} hint={hint} error={error} className={className}>
      <InputGroup className="h-9">
        <InputGroupInput
          id={id}
          name={name}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={text}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, { error, hint })}
          onChange={(e) => {
            setLeft(false)
            change(e.target.value, currency)
          }}
          onBlur={() => setLeft(true)}
          className="text-right tabular-nums"
        />
        <InputGroupAddon align="inline-end">
          {currencies.length === 1 ? (
            <InputGroupText>{currency}</InputGroupText>
          ) : (
            <Select value={currency} disabled={disabled} onValueChange={(next) => next && change(text, next as string)}>
              <SelectTrigger size="sm" aria-label={`Moneda de ${label}`} className="border-0 bg-transparent dark:bg-transparent">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {currencies.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </InputGroupAddon>
      </InputGroup>
      {name && <input type="hidden" name={`${name}Currency`} value={currency} />}
    </Field>
  )
}
