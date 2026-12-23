"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import {
  ACTION_TYPES,
  type ActionType,
  type AutonomyLevel,
  type AutonomyPolicies,
} from "@/lib/api/autonomy-types"
import { updateSystemSettings } from "@/server-actions/system-settings"

export const LEVEL_LABELS: Record<AutonomyLevel, string> = {
  AUTONOMOUS: "Autónomo",
  PREPARE: "Preparar para aprobar",
  EXTERNAL: "Requiere aprobación externa",
}

export const ACTION_LABELS: Record<ActionType, string> = {
  search: "Buscar",
  enrich_company: "Enriquecer empresa",
  assess: "Evaluar",
  propose_companies: "Proponer empresas",
  create_company_target: "Crear empresa objetivo",
  draft_outreach: "Redactar contacto",
  resume_version: "Versión de CV",
  send: "Enviar",
}

const LEVELS: AutonomyLevel[] = ["AUTONOMOUS", "PREPARE", "EXTERNAL"]

export function AutonomyPoliciesSection({ policies }: { policies: AutonomyPolicies }) {
  const [values, setValues] = useState<AutonomyPolicies>(policies)
  const [isPending, startTransition] = useTransition()

  const delta: Partial<AutonomyPolicies> = {}
  for (const action of ACTION_TYPES) {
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
        <CardTitle className="text-sm">Nivel de autonomía por tipo de acción</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {ACTION_TYPES.map((action) => {
          const id = `autonomy-${action}`
          const isSend = action === "send"
          return (
            <div key={action} className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:items-center">
              <Label htmlFor={id}>{ACTION_LABELS[action]}</Label>
              <div className="space-y-1">
                <select
                  id={id}
                  className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm disabled:opacity-60"
                  value={isSend ? "EXTERNAL" : values[action]}
                  disabled={isSend || isPending}
                  aria-describedby={isSend ? "autonomy-send-note" : undefined}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, [action]: e.target.value as AutonomyLevel }))
                  }
                >
                  {LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {LEVEL_LABELS[level]}
                    </option>
                  ))}
                </select>
                {isSend && (
                  <p id="autonomy-send-note" className="text-xs text-muted-foreground">
                    Fijo por RULE-001: nada sale al exterior sin tu aprobación explícita.
                  </p>
                )}
              </div>
            </div>
          )
        })}
        <Button onClick={submit} disabled={isPending || !hasChanges}>
          {isPending ? "Guardando…" : "Guardar autonomía"}
        </Button>
      </CardContent>
    </Card>
  )
}
