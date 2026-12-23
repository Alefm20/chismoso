"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { TextField } from "@/components/ds/forms/fields"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { FormDialog, required, text } from "@/components/ds/screens/form-dialog"
import { Button } from "@/components/ui/button"
import { ApiError, errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { KnowledgeCuration, KnowledgeNodeDetail, KnowledgeStatus } from "@/lib/api/knowledge-types"
import { curateKnowledgeNode } from "@/server-actions/knowledge"
import { isRoot } from "./labels"

type Action = KnowledgeCuration["decision"]

// Solo las acciones con sentido para el estado actual (RULE-016: lo
// deducido o por confirmar no es un hecho hasta que una persona lo confirma).
const ACTIONS_BY_STATUS: Record<KnowledgeStatus, Action[]> = {
  INFERRED: ["CONFIRM", "CORRECT", "REJECT"],
  PENDING: ["CONFIRM", "CORRECT", "REJECT"],
  CONFIRMED: ["CORRECT", "OBSOLETE", "REJECT"],
  REJECTED: ["CONFIRM", "CORRECT"],
  OBSOLETE: ["CONFIRM"],
}

const SUCCESS: Record<Action, string> = {
  CONFIRM: "Dato confirmado",
  CORRECT: "Dato corregido",
  OBSOLETE: "Marcado como obsoleto",
  REJECT: "Dato rechazado",
}

const GONE = "Este dato ya no está disponible para ti: puede que haya cambiado mientras lo mirabas. Se ha actualizado la lista."

interface CurationActionsProps {
  node: KnowledgeNodeDetail
  onChanged: () => void
}

/** Confirmar, corregir, rechazar o marcar como obsoleto. Solo con cerebro.editar. */
export function CurationActions({ node, onChanged }: CurationActionsProps) {
  const router = useRouter()
  const { can } = usePermissions()
  const [pending, startTransition] = useTransition()
  const actions = isRoot(node.type) || !can("cerebro.editar") ? [] : (ACTIONS_BY_STATUS[node.status] ?? [])

  /** Guarda. Si el dato ya no está para esta persona (404), lo explica y actualiza; otro fallo se lanza. */
  async function curate(curation: KnowledgeCuration) {
    try {
      unwrapAction(await curateKnowledgeNode(node.id, curation))
      toast.success(SUCCESS[curation.decision])
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 404)) throw err
      toast.error(GONE)
    }
    router.refresh()
    onChanged()
  }

  const run = (decision: Exclude<Action, "CORRECT">) =>
    startTransition(async () => {
      try {
        await curate({ decision })
      } catch (err) {
        toast.error(`No se pudo guardar: ${errorMessage(err)}`)
      }
    })

  if (actions.length === 0) return null

  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Qué hacer con este dato">
      {actions.includes("CONFIRM") && (
        <Button size="sm" disabled={pending} onClick={() => run("CONFIRM")}>
          Confirmar
        </Button>
      )}
      {actions.includes("CORRECT") && (
        <FormDialog
          title={`Corregir «${node.label}»`}
          description="Al corregirlo queda confirmado, con el texto nuevo."
          trigger={
            <Button variant="outline" size="sm" disabled={pending}>
              Corregir
            </Button>
          }
          validate={(form) => required(form, ["label"])}
          onSubmit={(form) => curate({ decision: "CORRECT", label: text(form, "label") })}
          submitLabel="Guardar corrección"
          successMessage={null}
        >
          {(errors) => <TextField id="brain-correct-label" name="label" label="Texto" defaultValue={node.label} maxLength={300} error={errors.label} />}
        </FormDialog>
      )}
      {actions.includes("OBSOLETE") && (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => run("OBSOLETE")}>
          Marcar como obsoleto
        </Button>
      )}
      {actions.includes("REJECT") && (
        <Button variant="destructive" size="sm" disabled={pending} onClick={() => run("REJECT")}>
          Rechazar
        </Button>
      )}
    </div>
  )
}
