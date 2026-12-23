"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { validateSendLimits, type SendLimits } from "@/lib/api/send-types"
import { updateSystemSettings } from "@/server-actions/system-settings"

type Values = Record<keyof SendLimits, string>

function toValues(l: SendLimits): Values {
  return {
    perDay: String(l.perDay),
    domainCooldownDays: String(l.domainCooldownDays),
    unsubscribeLine: l.unsubscribeLine,
    timezone: l.timezone,
    recipientDefaultTimezone: l.recipientDefaultTimezone,
  }
}

// REQ-095 AC3/AC4/AC6/AC8. Los cambios se validan aquí y en la API (zod) y quedan auditados.
export function SendSettingsSection({ limits }: { limits: SendLimits }) {
  const [values, setValues] = useState<Values>(toValues(limits))
  const [isPending, startTransition] = useTransition()
  const errors = validateSendLimits(values)
  const invalid = Object.keys(errors).length > 0

  function set(key: keyof SendLimits, value: string) {
    setValues((prev) => ({ ...prev, [key]: value }))
  }

  function submit() {
    if (invalid) {
      toast.error("Revisa los campos marcados en rojo")
      return
    }
    const delta: Partial<SendLimits> = {}
    const perDay = Number(values.perDay)
    const cooldown = Number(values.domainCooldownDays)
    if (perDay !== limits.perDay) delta.perDay = perDay
    if (cooldown !== limits.domainCooldownDays) delta.domainCooldownDays = cooldown
    if (values.unsubscribeLine.trim() !== limits.unsubscribeLine) delta.unsubscribeLine = values.unsubscribeLine.trim()
    if (values.timezone.trim() !== limits.timezone) delta.timezone = values.timezone.trim()
    if (values.recipientDefaultTimezone.trim() !== limits.recipientDefaultTimezone) {
      delta.recipientDefaultTimezone = values.recipientDefaultTimezone.trim()
    }
    if (Object.keys(delta).length === 0) {
      toast.info("No hay cambios que guardar")
      return
    }
    startTransition(async () => {
      const result = await updateSystemSettings({ sendLimits: delta })
      if (result.error) toast.error(result.error)
      else toast.success("Límites de envío guardados")
    })
  }

  function field(key: keyof SendLimits, label: string, hint: string, input: "number" | "text" = "text") {
    const id = `send-${key}`
    const error = errors[key]
    return (
      <div className="grid gap-1 sm:grid-cols-[16rem_1fr] sm:items-start">
        <Label htmlFor={id} className="sm:pt-2">
          {label}
        </Label>
        <div className="space-y-1">
          <Input
            id={id}
            type={input}
            inputMode={input === "number" ? "numeric" : undefined}
            min={input === "number" ? 0 : undefined}
            step={input === "number" ? 1 : undefined}
            className={input === "number" ? "max-w-32" : "max-w-xs"}
            value={values[key]}
            aria-invalid={Boolean(error)}
            aria-describedby={`${id}-hint`}
            onChange={(e) => set(key, e.target.value)}
          />
          <p id={`${id}-hint`} className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {error ?? hint}
          </p>
        </div>
      </div>
    )
  }

  const lineError = errors.unsubscribeLine

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Límites de envío</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <p className="text-sm text-muted-foreground">
            Lo que supera un límite no se pierde: queda en la cola de envíos (Comunicaciones) y sale en el
            horario laboral del destinatario. Responder en un hilo existente y los seguimientos programados no cuentan.
          </p>
          {field("perDay", "Primeros contactos por día", "Entre 1 y 500, por día natural en tu zona horaria.", "number")}
          {field(
            "domainCooldownDays",
            "Días entre contactos al mismo dominio",
            "0 desactiva la espera; máximo 60.",
            "number",
          )}
          {field("timezone", "Tu zona horaria", "Define cuándo empieza el día para el límite diario (p. ej. America/Caracas).")}
          {field(
            "recipientDefaultTimezone",
            "Zona del destinatario por defecto",
            "Se usa para el horario laboral cuando no se conoce la suya (p. ej. Europe/Madrid).",
          )}
          <div className="grid gap-1 sm:grid-cols-[16rem_1fr] sm:items-start">
            <Label htmlFor="send-unsubscribeLine" className="sm:pt-2">
              Línea de baja
            </Label>
            <div className="space-y-1">
              <Textarea
                id="send-unsubscribeLine"
                rows={3}
                value={values.unsubscribeLine}
                aria-invalid={Boolean(lineError)}
                aria-describedby="send-unsubscribeLine-hint"
                onChange={(e) => set("unsubscribeLine", e.target.value)}
              />
              <p id="send-unsubscribeLine-hint" className={lineError ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                {lineError ?? "Se añade al final de cada primer correo y forma parte de lo que apruebas. Quien responda BAJA entra en la lista."}
              </p>
            </div>
          </div>
          <Button type="submit" disabled={isPending || invalid}>
            {isPending ? "Guardando…" : "Guardar límites"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
