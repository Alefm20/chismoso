"use client"
import { useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { Field } from "@/components/ds/forms/field"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { OneTimeLink } from "@/lib/api/access-types"
import { formatZonedDateTime } from "@/lib/date"

export type LinkToShow = OneTimeLink & { title: string; description: string }

/**
 * Enseña un enlace de un solo uso. Solo vive en el estado de la pantalla y se olvida al
 * cerrar; no se cierra pulsando fuera, porque no se puede volver a ver.
 */
export function LinkDialog({ value, onClose }: { value: LinkToShow | null; onClose: () => void }) {
  return (
    <Dialog open={value !== null} onOpenChange={(open) => !open && onClose()} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        {value && <LinkBody value={value} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function LinkBody({ value, onClose }: { value: LinkToShow; onClose: () => void }) {
  const [copied, setCopied] = useState<"si" | "fallo" | null>(null)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value.link)
      setCopied("si")
    } catch {
      setCopied("fallo")
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{value.title}</DialogTitle>
        <DialogDescription>{value.description}</DialogDescription>
      </DialogHeader>
      <Field id="one-time-link" label="Enlace" hint={`Solo se muestra ahora. Sirve una vez y caduca el ${formatZonedDateTime(value.expiresAt, "America/Havana")} (hora de Cuba).`}>
        <Input id="one-time-link" readOnly value={value.link} aria-describedby="one-time-link-hint" onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <p role="status" className="min-h-5 text-sm text-muted-foreground">
        {copied === "si" ? "Copiado. Pásaselo solo a esa persona." : copied === "fallo" ? "No se pudo copiar: selecciona el enlace y cópialo a mano." : ""}
      </p>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Ya lo he guardado
        </Button>
        <Button onClick={() => void copy()}>
          {copied === "si" ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          Copiar enlace
        </Button>
      </DialogFooter>
    </>
  )
}
