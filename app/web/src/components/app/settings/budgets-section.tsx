"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Budgets } from "@/lib/api/autonomy-types"
import { updateSystemSettings } from "@/server-actions/system-settings"

const FIELDS: { key: keyof Budgets; label: string }[] = [
  { key: "claudeRunsPerDay", label: "Ejecuciones de Claude al día" },
  { key: "tokensPerDay", label: "Tokens al día" },
  { key: "draftsPerDay", label: "Borradores al día" },
  { key: "searchesPerDay", label: "Búsquedas al día" },
]

function isValid(raw: string) {
  return /^\d+$/.test(raw.trim())
}

export function BudgetsSection({ budgets }: { budgets: Budgets }) {
  const [values, setValues] = useState<Record<keyof Budgets, string>>({
    claudeRunsPerDay: String(budgets.claudeRunsPerDay),
    tokensPerDay: String(budgets.tokensPerDay),
    draftsPerDay: String(budgets.draftsPerDay),
    searchesPerDay: String(budgets.searchesPerDay),
  })
  const [isPending, startTransition] = useTransition()

  const invalid = FIELDS.filter((f) => !isValid(values[f.key])).map((f) => f.key)

  function submit() {
    if (invalid.length > 0) {
      toast.error("Los presupuestos deben ser números enteros mayores o iguales que 0")
      return
    }
    const delta: Partial<Budgets> = {}
    for (const { key } of FIELDS) {
      const n = Number(values[key])
      if (n !== budgets[key]) delta[key] = n
    }
    if (Object.keys(delta).length === 0) {
      toast.info("No hay cambios que guardar")
      return
    }
    startTransition(async () => {
      const result = await updateSystemSettings({ budgets: delta })
      if (result.error) toast.error(result.error)
      else toast.success("Presupuestos guardados")
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Presupuestos diarios</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          {FIELDS.map(({ key, label }) => {
            const id = `budget-${key}`
            const isInvalid = invalid.includes(key)
            return (
              <div key={key} className="grid gap-1 sm:grid-cols-[16rem_10rem] sm:items-center">
                <Label htmlFor={id}>{label}</Label>
                <div>
                  <Input
                    id={id}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    value={values[key]}
                    aria-invalid={isInvalid}
                    aria-describedby={isInvalid ? `${id}-error` : undefined}
                    onChange={(e) => setValues((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                  {isInvalid && (
                    <p id={`${id}-error`} className="mt-1 text-xs text-destructive">
                      Debe ser un entero mayor o igual que 0.
                    </p>
                  )}
                </div>
              </div>
            )
          })}
          <Button type="submit" disabled={isPending || invalid.length > 0}>
            {isPending ? "Guardando…" : "Guardar presupuestos"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
