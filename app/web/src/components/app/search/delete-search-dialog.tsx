"use client"

import { useState, useTransition } from "react"
import { Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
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
import { deleteSearch } from "@/server-actions/search"

// Eliminar una búsqueda con confirmación (patrón de resume-section.tsx).
// Se borran la búsqueda y su historial; lo que encontró se conserva.
export function DeleteSearchDialog({ definition }: { definition: { id: string; name: string } }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function handleDelete() {
    setError(null)
    startTransition(async () => {
      const result = await deleteSearch(definition.id)
      if (result.error) {
        setError(result.error)
        return
      }
      toast.success("Búsqueda eliminada")
      setOpen(false)
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setError(null)
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Trash2Icon data-icon="inline-start" />
        Eliminar
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Eliminar «{definition.name}»</DialogTitle>
          <DialogDescription>
            Se borran la búsqueda y su historial de ejecuciones. Las ofertas y empresas que
            encontró se conservan. Esta acción no se puede deshacer.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancelar</DialogClose>
          <Button variant="destructive" disabled={isPending} onClick={handleDelete}>
            {isPending ? "Eliminando…" : "Eliminar búsqueda"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
