"use client"
// Alta de un agente programado. Los límites son los de la API (goals/scheduled-agents.ts), que es quien decide.
import { useState } from "react"
import { PlusIcon } from "lucide-react"
import { HOUR_OPTIONS } from "@/components/app/collection/collection-labels"
import { CheckboxField, SelectField, TextAreaField, TextField } from "@/components/ds/forms/fields"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { FormDialog, required, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { Button } from "@/components/ui/button"
import { unwrapAction } from "@/lib/api/api-errors"
import type { NewScheduledAgent, ScheduledKind } from "@/lib/api/autonomy-types"
import { createScheduledAgent } from "@/server-actions/agent-goals"
import { AGENT_TYPES, DEFAULT_BUDGET, DEFAULT_MIN_CHANGE_PCT, typesFor, WEEKDAYS } from "./scheduled-agents"

/** El formulario como lo pide la API. */
function read(f: FormData): NewScheduledAgent {
  const kind = text(f, "kind") as ScheduledKind
  return {
    kind,
    title: text(f, "title"),
    description: text(f, "description") || undefined,
    schedule: { hour: Number(text(f, "hour")), weekdays: WEEKDAYS.flatMap((_, i) => (f.has(`day-${i + 1}`) ? [i + 1] : [])) },
    budget: { maxTurns: Number(text(f, "maxTurns")), tokensPerDay: Number(text(f, "tokensPerDay")) },
    ...(kind === "VIGILAR_PRECIOS" ? { params: { minChangePct: Number(text(f, "minChangePct").replace(",", ".")) } } : {}),
  }
}

function validate(f: FormData): FieldErrors {
  const errors = required(f, ["kind", "title"])
  if (errors.kind) return { kind: "Elige qué hace" }
  const { title, schedule, budget, params } = read(f)
  if (title && title.length < 3) errors.title = "Escribe al menos 3 letras"
  if (schedule.weekdays.length === 0) errors.weekdays = "Elige al menos un día"
  if (params && !(params.minChangePct >= 0.1 && params.minChangePct <= 100)) errors.minChangePct = "Entre 0.1 y 100"
  const between = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max
  if (!between(budget.tokensPerDay, 1000, 2_000_000)) errors.tokensPerDay = "Entre 1000 y 2000000, sin puntos ni comas"
  if (!between(budget.maxTurns, 5, 50)) errors.maxTurns = "Entre 5 y 50"
  return errors
}

function Fields({ errors }: { errors: FieldErrors }) {
  const { allowed, denied } = typesFor(usePermissions().can)
  const [kind, setKind] = useState<ScheduledKind | null>(allowed[0] ?? null)
  const type = kind && AGENT_TYPES[kind]
  return (
    <>
      <SelectField
        id="agent-kind"
        name="kind"
        label="Qué hace"
        options={allowed.map((k) => ({ value: k, label: AGENT_TYPES[k].label }))}
        value={kind}
        onValueChange={(k) => setKind(k as ScheduledKind)}
        emptyLabel="Tu rol no permite ninguno"
        error={errors.kind}
        hint={type?.detail}
      />
      {denied.length > 0 && <p className="text-xs text-muted-foreground">No puedes crear: {denied.map((k) => AGENT_TYPES[k].label).join(", ")}. A tu rol le faltan permisos que necesitan.</p>}
      {type && (
        // Cada tipo trae su nombre y su horario: al cambiarlo se empieza de nuevo.
        <div key={kind} className="flex flex-col gap-4">
          <TextField id="agent-title" name="title" label="Nombre" defaultValue={type.label} maxLength={200} error={errors.title} />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">Días</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-3">
              {WEEKDAYS.map((day, i) => (
                <CheckboxField key={day} id={`agent-day-${i + 1}`} name={`day-${i + 1}`} label={day} defaultChecked={type.schedule.weekdays.includes(i + 1)} />
              ))}
            </div>
            {errors.weekdays && (
              <p role="alert" className="text-xs text-destructive">
                {errors.weekdays}
              </p>
            )}
          </fieldset>
          <SelectField id="agent-hour" name="hour" label="Hora de Cuba" options={HOUR_OPTIONS} defaultValue={String(type.schedule.hour)} />
          {kind === "VIGILAR_PRECIOS" && (
            <TextField id="agent-change" name="minChangePct" label="Cambio mínimo (%)" inputMode="decimal" defaultValue={String(DEFAULT_MIN_CHANGE_PCT)} hint="Solo destaca los precios que cambiaron esto o más." error={errors.minChangePct} />
          )}
          <TextAreaField id="agent-description" name="description" label="Instrucciones (opcional)" maxLength={2000} hint="En qué fijarse, por ejemplo «solo paneles e inversores»." error={errors.description} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="agent-tokens" name="tokensPerDay" label="Tokens al día" inputMode="numeric" defaultValue={String(DEFAULT_BUDGET.tokensPerDay)} hint="Gastados estos, no empieza otra vez hasta mañana." error={errors.tokensPerDay} />
            <TextField id="agent-turns" name="maxTurns" label="Pasos por vez" inputMode="numeric" defaultValue={String(type.maxTurns ?? DEFAULT_BUDGET.maxTurns)} hint="Cuánto puede trabajar cada vez." error={errors.maxTurns} />
          </div>
        </div>
      )}
    </>
  )
}

export function ScheduledAgentDialog() {
  return (
    <FormDialog
      title="Nuevo agente programado"
      description="Trabaja con tus permisos: si los pierdes, se pausa. Para cambiarlo después, detenlo y crea otro."
      trigger={
        <Button>
          <PlusIcon aria-hidden />
          Nuevo agente
        </Button>
      }
      submitLabel="Crear agente"
      successMessage="Agente creado"
      validate={validate}
      onSubmit={async (f) => void unwrapAction(await createScheduledAgent(read(f)))}
    >
      {(errors) => <Fields errors={errors} />}
    </FormDialog>
  )
}
