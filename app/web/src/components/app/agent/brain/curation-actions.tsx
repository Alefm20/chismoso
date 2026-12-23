"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type {
  KnowledgeCuration,
  KnowledgeNodeDetail,
  KnowledgeStatus,
} from "@/lib/api/knowledge-types"
import { curateKnowledgeNode } from "@/server-actions/knowledge"

type Action = "CONFIRM" | "CORRECT" | "OBSOLETE" | "REJECT"

// Solo las acciones con sentido para el estado actual (RULE-016: lo
// inferido/pendiente no es un hecho hasta que la persona lo confirma).
const ACTIONS_BY_STATUS: Record<KnowledgeStatus, Action[]> = {
  INFERRED: ["CONFIRM", "CORRECT", "REJECT"],
  PENDING: ["CONFIRM", "CORRECT", "REJECT"],
  CONFIRMED: ["CORRECT", "OBSOLETE", "REJECT"],
  REJECTED: ["CONFIRM", "CORRECT"],
  OBSOLETE: ["CONFIRM"],
}

const SUCCESS: Record<Action, string> = {
  CONFIRM: "Conocimiento confirmado",
  CORRECT: "Conocimiento corregido",
  OBSOLETE: "Marcado como obsoleto",
  REJECT: "Conocimiento rechazado",
}

interface CurationActionsProps {
  node: KnowledgeNodeDetail
  onChanged: () => void
}

export function CurationActions({ node, onChanged }: CurationActionsProps) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [correctOpen, setCorrectOpen] = useState(false)
  const [label, setLabel] = useState(node.label)
  // El nodo raíz (la persona) no se cura: la API también lo rechaza.
  const actions = node.type === "Person" ? [] : (ACTIONS_BY_STATUS[node.status] ?? [])

  function run(curation: KnowledgeCuration, after?: () => void) {
    startTransition(async () => {
      const result = await curateKnowledgeNode(node.id, curation)
      if (result.error !== null) {
        toast.error(`No se pudo guardar: ${result.error}`)
        return
      }
      toast.success(SUCCESS[curation.decision])
      after?.()
      router.refresh()
      onChanged()
    })
  }

  if (actions.length === 0) return null

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Acciones de curación">
      {actions.includes("CONFIRM") && (
        <Button size="sm" disabled={pending} onClick={() => run({ decision: "CONFIRM" })}>
          Confirmar
        </Button>
      )}
      {actions.includes("CORRECT") && (
        <Dialog
          open={correctOpen}
          onOpenChange={(open) => {
            setCorrectOpen(open)
            if (open) setLabel(node.label)
          }}
        >
          <DialogTrigger render={<Button variant="outline" size="sm" disabled={pending} />}>
            Corregir
          </DialogTrigger>
          <DialogContent>
            <form
              className="grid gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                const trimmed = label.trim()
                if (!trimmed) return
                run({ decision: "CORRECT", label: trimmed }, () => setCorrectOpen(false))
              }}
            >
              <DialogHeader>
                <DialogTitle>Corregir «{node.label}»</DialogTitle>
                <DialogDescription>
                  Al corregirlo queda confirmado por ti con la nueva etiqueta.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-2">
                <Label htmlFor="brain-correct-label">Etiqueta</Label>
                <Input
                  id="brain-correct-label"
                  value={label}
                  maxLength={300}
                  required
                  onChange={(e) => setLabel(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={pending || !label.trim()}>
                  Guardar corrección
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {actions.includes("OBSOLETE") && (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => run({ decision: "OBSOLETE" })}
        >
          Marcar obsoleto
        </Button>
      )}
      {actions.includes("REJECT") && (
        <Button
          variant="destructive"
          size="sm"
          disabled={pending}
          onClick={() => run({ decision: "REJECT" })}
        >
          Rechazar
        </Button>
      )}
    </div>
  )
}
