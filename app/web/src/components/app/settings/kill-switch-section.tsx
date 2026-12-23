"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { setKillSwitch } from "@/server-actions/system-settings"

export function KillSwitchSection({
  enabled,
  enabledAt,
}: {
  enabled: boolean
  enabledAt: string | null
}) {
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  const next = !enabled

  function confirm() {
    startTransition(async () => {
      const result = await setKillSwitch(next)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success(next ? "Parada de emergencia activada" : "Parada de emergencia desactivada")
      setOpen(false)
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Parada de emergencia</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm" role="status">
          Estado: <strong>{enabled ? "Activada" : "Desactivada"}</strong>
          {enabled && enabledAt && (
            <> · desde el {new Date(enabledAt).toLocaleString("es-ES")}</>
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          Al activarla, el agente deja de trabajar en segundo plano: no se lanzan nuevas
          ejecuciones de objetivos, se detienen las acciones autónomas (búsquedas, evaluaciones,
          borradores, versiones de CV…) y no se gasta presupuesto de Claude. Tus datos y lo que ya
          esté preparado se conservan; puedes desactivarla cuando quieras.
        </p>
        <Button variant={enabled ? "outline" : "destructive"} onClick={() => setOpen(true)}>
          {enabled ? "Desactivar parada de emergencia" : "Activar parada de emergencia"}
        </Button>

        <Dialog open={open} onOpenChange={(o) => !isPending && setOpen(o)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {next ? "¿Activar la parada de emergencia?" : "¿Desactivar la parada de emergencia?"}
              </DialogTitle>
              <DialogDescription>
                {next
                  ? "El agente dejará de ejecutar cualquier acción en segundo plano hasta que la desactives."
                  : "El agente volverá a trabajar en segundo plano según tus políticas y presupuestos."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)} disabled={isPending}>
                Cancelar
              </Button>
              <Button variant={next ? "destructive" : "default"} onClick={confirm} disabled={isPending}>
                {isPending ? "Aplicando…" : next ? "Sí, activar" : "Sí, desactivar"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  )
}
