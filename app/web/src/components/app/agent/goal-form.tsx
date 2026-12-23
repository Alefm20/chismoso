"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { AgentGoalKind } from "@/lib/api/autonomy-types"
import { createGoal } from "@/server-actions/agent-goals"

export const goalKindLabel: Record<AgentGoalKind, string> = {
  JOBS: "Empleo",
  EMPLOYER: "Empleador",
  CLIENT: "Cliente",
}

export interface SearchOption {
  id: string
  name: string
}

export function GoalForm({ searches }: { searches: SearchOption[] }) {
  const [kind, setKind] = useState<AgentGoalKind>("JOBS")
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [target, setTarget] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [pending, startTransition] = useTransition()

  const titleValid = title.trim().length >= 3 && title.trim().length <= 200

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!titleValid) return
    const targetCount = target ? Number(target) : undefined
    startTransition(async () => {
      const res = await createGoal({
        kind,
        title: title.trim(),
        description: description.trim() || undefined,
        targetCount: targetCount && targetCount > 0 ? targetCount : undefined,
        searchDefinitionIds: selected,
      })
      if (res.error) {
        toast.error(`No se pudo crear el objetivo: ${res.error}`)
        return
      }
      toast.success("Objetivo creado")
      setTitle("")
      setDescription("")
      setTarget("")
      setSelected([])
    })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-border p-4" aria-label="Nuevo objetivo">
      <h2 className="text-base font-semibold">Nuevo objetivo</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="goal-kind">Tipo</Label>
          <select
            id="goal-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as AgentGoalKind)}
            className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
          >
            {(Object.keys(goalKindLabel) as AgentGoalKind[]).map((k) => (
              <option key={k} value={k}>
                {goalKindLabel[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="goal-target">Meta (opcional)</Label>
          <Input
            id="goal-target"
            type="number"
            min={1}
            inputMode="numeric"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="goal-title">Título</Label>
        <Input
          id="goal-title"
          required
          minLength={3}
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="goal-description">Descripción</Label>
        <Textarea
          id="goal-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Búsquedas vinculadas</legend>
        {searches.length === 0 ? (
          <p className="text-xs text-muted-foreground">No hay búsquedas configuradas.</p>
        ) : (
          <ul className="space-y-1">
            {searches.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  id={`goal-search-${s.id}`}
                  checked={selected.includes(s.id)}
                  onChange={() => toggle(s.id)}
                />
                <label htmlFor={`goal-search-${s.id}`}>{s.name}</label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      <Button type="submit" disabled={pending || !titleValid}>
        {pending ? "Creando…" : "Crear objetivo"}
      </Button>
    </form>
  )
}
