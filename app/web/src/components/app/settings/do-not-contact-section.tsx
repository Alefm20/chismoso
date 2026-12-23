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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  DNC_KIND_LABEL,
  DNC_REASON_LABEL,
  formatDate,
  type DoNotContactEntry,
  type DoNotContactReason,
} from "@/lib/api/send-types"
import { addDoNotContact, removeDoNotContact } from "@/server-actions/do-not-contact"

const REASONS = Object.keys(DNC_REASON_LABEL) as DoNotContactReason[]

// REQ-095 AC1/AC9 · DEC-101: la lista se muestra con el valor completo (uso personal).
export function DoNotContactSection({ entries, timeZone }: { entries: DoNotContactEntry[]; timeZone?: string }) {
  const [value, setValue] = useState("")
  const [reason, setReason] = useState<DoNotContactReason>("MANUAL")
  const [note, setNote] = useState("")
  const [toRemove, setToRemove] = useState<DoNotContactEntry | null>(null)
  const [isPending, startTransition] = useTransition()

  function add() {
    if (!value.trim()) {
      toast.error("Escribe un email o un dominio")
      return
    }
    startTransition(async () => {
      const result = await addDoNotContact({
        value: value.trim(),
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Añadido a la lista de no contactar")
      setValue("")
      setNote("")
      setReason("MANUAL")
    })
  }

  function confirmRemove() {
    if (!toRemove) return
    const entry = toRemove
    startTransition(async () => {
      const result = await removeDoNotContact(entry.id)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Quitado de la lista de no contactar")
      setToRemove(null)
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Lista de no contactar</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Ningún correo sale a un email o dominio de esta lista (un dominio incluye sus subdominios). Se añade
          sola cuando alguien responde BAJA; aquí puedes revertirlo.
        </p>

        <form
          className="grid gap-2 sm:grid-cols-[1fr_12rem_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="dnc-value">Email o dominio</Label>
            <Input
              id="dnc-value"
              placeholder="persona@empresa.com o empresa.com"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dnc-reason">Motivo</Label>
            <select
              id="dnc-reason"
              className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm"
              value={reason}
              onChange={(e) => setReason(e.target.value as DoNotContactReason)}
            >
              {REASONS.map((r) => (
                <option key={r} value={r}>
                  {DNC_REASON_LABEL[r]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="dnc-note">Nota (opcional)</Label>
            <Input id="dnc-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <Button type="submit" disabled={isPending}>
            Añadir
          </Button>
        </form>

        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">La lista está vacía.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Valor</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Fecha</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="font-medium break-all">
                    {e.value}
                    {e.note && <span className="block text-xs font-normal text-muted-foreground">{e.note}</span>}
                  </TableCell>
                  <TableCell>{DNC_KIND_LABEL[e.kind]}</TableCell>
                  <TableCell>{DNC_REASON_LABEL[e.reason] ?? e.reason}</TableCell>
                  <TableCell>{formatDate(e.createdAt, timeZone)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Quitar ${e.value}`}
                      onClick={() => setToRemove(e)}
                      disabled={isPending}
                    >
                      Quitar
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <Dialog open={toRemove !== null} onOpenChange={(o) => !isPending && !o && setToRemove(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>¿Quitar de la lista de no contactar?</DialogTitle>
              <DialogDescription>
                {toRemove
                  ? `${toRemove.value} podrá volver a recibir correos tuyos si apruebas un borrador para él.`
                  : ""}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setToRemove(null)} disabled={isPending}>
                Cancelar
              </Button>
              <Button variant="destructive" onClick={confirmRemove} disabled={isPending}>
                {isPending ? "Quitando…" : "Sí, quitar"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  )
}
