"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { CheckIcon, PencilIcon, Trash2Icon, XIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import type { ProfessionalFact } from "@/lib/api/profile-types"
import type { ListView } from "@/hooks/use-list-view"
import { deleteFact, reviewFact } from "@/server-actions/profile"

const STATUS_VARIANT: Record<ProfessionalFact["status"], "default" | "secondary" | "outline"> = {
  PENDING_REVIEW: "outline",
  CONFIRMED: "default",
  CORRECTED: "secondary",
  REJECTED: "outline",
}

const STATUS_LABEL: Record<ProfessionalFact["status"], string> = {
  PENDING_REVIEW: "Pendiente de revisión",
  CONFIRMED: "Confirmado",
  CORRECTED: "Corregido",
  REJECTED: "Rechazado",
}

function DeleteFactDialog({ fact }: { fact: ProfessionalFact }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)

  function handleDelete() {
    startTransition(async () => {
      const result = await deleteFact(fact.id)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Hecho eliminado")
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="icon-xs" variant="ghost" />}>
        <Trash2Icon className="text-destructive" />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Eliminar hecho</DialogTitle>
          <DialogDescription>
            Se borrará &quot;{fact.content}&quot; permanentemente. Esta acción no se puede
            deshacer.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancelar</DialogClose>
          <Button variant="destructive" disabled={isPending} onClick={handleDelete}>
            {isPending ? "Eliminando…" : "Eliminar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Hecho de perfil en vista tarjeta o lista (misma lógica, layout según
 * `view`), igual patrón que PostCard/EntityCard/ListItem en Ingenius4.0
 * pero sin media/idiomas: aquí el contenido es texto + badges + acciones.
 */
export function FactCard({ fact, view }: { fact: ProfessionalFact; view: ListView }) {
  const [isPending, startTransition] = useTransition()
  const [editing, setEditing] = useState(false)
  const [content, setContent] = useState(fact.content)

  function run(decision: "CONFIRM" | "CORRECT" | "REJECT") {
    startTransition(async () => {
      const result = await reviewFact(fact.id, decision, decision === "CORRECT" ? content : undefined)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(
        decision === "CONFIRM"
          ? "Hecho confirmado"
          : decision === "CORRECT"
            ? "Hecho editado"
            : "Hecho rechazado",
      )
      setEditing(false)
    })
  }

  const badges = (
    <>
      <Badge variant="secondary">{fact.kind}</Badge>
      <Badge variant={STATUS_VARIANT[fact.status]}>{STATUS_LABEL[fact.status]}</Badge>
    </>
  )

  const actions = !editing && (
    <div className="flex gap-1.5">
      {fact.status === "PENDING_REVIEW" && (
        <Button size="icon-xs" variant="outline" disabled={isPending} onClick={() => run("CONFIRM")}>
          <CheckIcon />
        </Button>
      )}
      <Button size="icon-xs" variant="outline" disabled={isPending} onClick={() => setEditing(true)}>
        <PencilIcon />
      </Button>
      {fact.status === "PENDING_REVIEW" && (
        <Button size="icon-xs" variant="ghost" disabled={isPending} onClick={() => run("REJECT")}>
          <XIcon />
        </Button>
      )}
      <DeleteFactDialog fact={fact} />
    </div>
  )

  const editForm = editing && (
    <div className="space-y-2">
      <Textarea value={content} onChange={(e) => setContent(e.target.value)} rows={2} />
      <div className="flex gap-2">
        <Button size="sm" disabled={isPending} onClick={() => run("CORRECT")}>
          Guardar
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  )

  if (view === "list") {
    return (
      <Card size="sm" className="flex-row items-center gap-3 py-2 pr-3 pl-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">{badges}</div>
          {editForm || <p className="truncate text-sm">{fact.content}</p>}
        </div>
        {actions}
      </Card>
    )
  }

  return (
    <Card size="sm" className="flex h-full flex-col">
      <CardHeader className="flex flex-row flex-wrap items-center gap-1.5">{badges}</CardHeader>
      <CardContent className="flex-1">{editForm || <p className="text-sm">{fact.content}</p>}</CardContent>
      {actions && <CardFooter className="mt-auto">{actions}</CardFooter>}
    </Card>
  )
}
