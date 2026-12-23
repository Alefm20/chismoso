"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import type { Criterion, DisqualifyingCriterion, ScoringConfig } from "@/lib/api/scoring-types"
import { createScoringConfigVersion } from "@/server-actions/settings"

function emptyCriterion(): Criterion {
  return { key: "", label: "", weight: 1 }
}

function emptyDisqualifier(): DisqualifyingCriterion {
  return { key: "", label: "" }
}

export function ActiveConfigSection({ active }: { active: ScoringConfig | null }) {
  const [criteria, setCriteria] = useState<Criterion[]>(
    active?.criteria.length ? active.criteria : [emptyCriterion()],
  )
  const [disqualifying, setDisqualifying] = useState<DisqualifyingCriterion[]>(
    active?.disqualifyingCriteria ?? [],
  )
  const [threshold, setThreshold] = useState(active?.threshold ?? 0)
  const [aiExplanationEnabled, setAiExplanationEnabled] = useState(
    active?.aiExplanationEnabled ?? true,
  )
  const [isPending, startTransition] = useTransition()

  function updateCriterion(index: number, patch: Partial<Criterion>) {
    setCriteria((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  }

  function updateDisqualifier(index: number, patch: Partial<DisqualifyingCriterion>) {
    setDisqualifying((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)))
  }

  function submit() {
    startTransition(async () => {
      const result = await createScoringConfigVersion({
        criteria: criteria.filter((c) => c.key && c.label),
        disqualifyingCriteria: disqualifying.filter((d) => d.key && d.label),
        threshold,
        aiExplanationEnabled,
      })
      if (result.error) toast.error(result.error)
      else toast.success("Nueva versión activa creada")
    })
  }

  return (
    <div className="space-y-4">
      {active && (
        <p className="text-sm text-muted-foreground">
          Versión activa: v{active.version} · creada el{" "}
          {new Date(active.createdAt).toLocaleDateString("es-ES")}
        </p>
      )}
      {!active && (
        <p className="text-sm text-muted-foreground">
          Todavía no hay una configuración activa. Crea la primera versión.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Criterios</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {criteria.map((criterion, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                placeholder="clave"
                value={criterion.key}
                onChange={(e) => updateCriterion(i, { key: e.target.value })}
              />
              <Input
                placeholder="etiqueta"
                value={criterion.label}
                onChange={(e) => updateCriterion(i, { label: e.target.value })}
              />
              <Input
                type="number"
                placeholder="peso"
                className="w-24"
                value={criterion.weight}
                onChange={(e) => updateCriterion(i, { weight: Number(e.target.value) })}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setCriteria((prev) => prev.filter((_, idx) => idx !== i))}
              >
                ×
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCriteria((prev) => [...prev, emptyCriterion()])}
          >
            Añadir criterio
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Criterios excluyentes</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {disqualifying.map((d, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                placeholder="clave"
                value={d.key}
                onChange={(e) => updateDisqualifier(i, { key: e.target.value })}
              />
              <Input
                placeholder="etiqueta"
                value={d.label}
                onChange={(e) => updateDisqualifier(i, { label: e.target.value })}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setDisqualifying((prev) => prev.filter((_, idx) => idx !== i))}
              >
                ×
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDisqualifying((prev) => [...prev, emptyDisqualifier()])}
          >
            Añadir excluyente
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex items-center gap-2">
            <Label htmlFor="threshold" className="w-32">
              Umbral mínimo
            </Label>
            <Input
              id="threshold"
              type="number"
              className="w-24"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
          </div>
          <Separator />
          <div className="flex items-center gap-2">
            <Switch checked={aiExplanationEnabled} onCheckedChange={setAiExplanationEnabled} />
            <Label>Explicación de la IA habilitada</Label>
          </div>
        </CardContent>
      </Card>

      <Button disabled={isPending} onClick={submit}>
        {isPending ? "Guardando…" : "Guardar como nueva versión"}
      </Button>
    </div>
  )
}
