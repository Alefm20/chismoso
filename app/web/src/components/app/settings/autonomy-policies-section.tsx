"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { SelectField } from "@/components/ds/forms/fields"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  ACTION_TYPES,
  type ActionType,
  type AutonomyLevel,
  type AutonomyPolicies,
} from "@/lib/api/autonomy-types"
import { updateSystemSettings } from "@/server-actions/system-settings"

export const LEVEL_LABELS: Record<AutonomyLevel, string> = {
  AUTONOMOUS: "Lo hace solo",
  PREPARE: "Lo prepara y espera",
  EXTERNAL: "Siempre lo aprueba una persona",
}

export const ACTION_LABELS: Record<ActionType, string> = {
  search: "Buscar",
  assess: "Evaluar",
  send: "Enviar",
}

const LEVELS = (["AUTONOMOUS", "PREPARE", "EXTERNAL"] as const).map((value) => ({ value, label: LEVEL_LABELS[value] }))

export function AutonomyPoliciesSection({ policies }: { policies: AutonomyPolicies }) {
  const [values, setValues] = useState<AutonomyPolicies>(policies)
  const [isPending, startTransition] = useTransition()

  // Solo las que devuelve la API.
  const actions = ACTION_TYPES.filter((action) => action in policies)
  const delta: Partial<AutonomyPolicies> = {}
  for (const action of actions) {
    if (action !== "send" && values[action] !== policies[action]) delta[action] = values[action]
  }
  const hasChanges = Object.keys(delta).length > 0

  function submit() {
    startTransition(async () => {
      const result = await updateSystemSettings({ autonomyPolicies: delta })
      if (result.error) toast.error(result.error)
      else toast.success("Políticas de autonomía guardadas")
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Qué puede hacer el agente por su cuenta</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {actions.map((action) => {
            const isSend = action === "send"
            return (
              <SelectField
                key={action}
                id={`autonomy-${action}`}
                label={ACTION_LABELS[action]}
                options={LEVELS}
                value={isSend ? "EXTERNAL" : values[action]}
                disabled={isSend || isPending}
                hint={isSend ? "No se puede cambiar: nada sale de Chismoso sin que una persona lo apruebe." : undefined}
                onValueChange={(level) => setValues((prev) => ({ ...prev, [action]: level as AutonomyLevel }))}
              />
            )
          })}
        </div>
        <Button onClick={submit} disabled={isPending || !hasChanges}>
          {isPending ? "Guardando…" : "Guardar autonomía"}
        </Button>
      </CardContent>
    </Card>
  )
}
