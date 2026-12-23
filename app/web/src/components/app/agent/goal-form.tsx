"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { createGoal } from "@/server-actions/agent-goals"

export function GoalForm() {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [target, setTarget] = useState("")
  const [pending, startTransition] = useTransition()

  const titleValid = title.trim().length >= 3 && title.trim().length <= 200

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!titleValid) return
    const targetCount = target ? Number(target) : undefined
    startTransition(async () => {
      const res = await createGoal({
        title: title.trim(),
        description: description.trim() || undefined,
        targetCount: targetCount && targetCount > 0 ? targetCount : undefined,
      })
      if (res.error) {
        toast.error(`No se pudo crear el objetivo: ${res.error}`)
        return
      }
      toast.success("Objetivo creado")
      setTitle("")
      setDescription("")
      setTarget("")
    })
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-border p-4" aria-label="Nuevo objetivo">
      <h2 className="text-base font-semibold">Nuevo objetivo</h2>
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
      <Button type="submit" disabled={pending || !titleValid}>
        {pending ? "Creando…" : "Crear objetivo"}
      </Button>
    </form>
  )
}
