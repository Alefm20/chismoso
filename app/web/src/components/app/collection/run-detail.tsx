"use client"
// Las lecturas de un canal y, al abrir una, qué encontró y qué falló, en palabras claras.
import { useState, type ReactNode } from "react"
import { CUBA, plural } from "@/components/app/market/market-utils"
import { SourceLink } from "@/components/ds/market/source-link"
import { Can } from "@/components/ds/permissions/permissions"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Run } from "@/lib/api/collection-types"
import { formatZonedDateTime } from "@/lib/date"
import { formatDay } from "@/lib/fx/rates"
import { cancelRun } from "@/server-actions/collection"
import { absencesText, groupErrors, RunStatusBadge, stopReasonText } from "./collection-labels"

const MAX_LINKS = 5

export const runOrigin = (run: Run) => (run.scheduledFor ? `Lectura diaria del ${formatDay(run.scheduledFor)}` : "La pidió una persona")

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  )
}

export function RunErrors({ errors }: { errors: Run["errors"] }) {
  if (errors.length === 0) return null
  return (
    <section aria-label="Qué falló" className="flex flex-col gap-2">
      <h3 className="font-medium">Qué falló</h3>
      <ul className="flex flex-col divide-y rounded-lg border">
        {groupErrors(errors).map((g) => (
          <li key={g.key} className="flex flex-col gap-1 p-3">
            <p className="font-medium">
              {g.message}
              {g.count > 1 && <span className="font-normal text-muted-foreground"> · {g.count} veces</span>}
            </p>
            {g.hint && <p className="text-muted-foreground">{g.hint}</p>}
            {g.urls.slice(0, MAX_LINKS).map((url) => (
              <SourceLink key={url} name={url} href={url} />
            ))}
            {g.urls.length > MAX_LINKS && <p className="text-xs text-muted-foreground">Y {plural(g.urls.length - MAX_LINKS, "página más", "páginas más")}.</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function RunDetail({ run }: { run: Run }) {
  const { summary } = run
  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
        <Row label="Estado">
          <RunStatusBadge run={run} />
        </Row>
        <Row label="Origen">{runOrigin(run)}</Row>
        <Row label={run.queued ? "Pedida" : "Empezó"}>{formatZonedDateTime(run.startedAt, CUBA)}</Row>
        <Row label="Terminó">{run.endedAt ? formatZonedDateTime(run.endedAt, CUBA) : "—"}</Row>
        <Row label="Productos leídos">{run.itemsExtracted}</Row>
        <Row label="Sin precio">{run.itemsWithoutPrice}</Row>
        <Row label="Páginas abiertas">{run.pagesVisited}</Row>
        {summary && <Row label="Ofertas nuevas">{summary.newOffers}</Row>}
        {summary && <Row label="Precios nuevos en el historial">{summary.priceChanges}</Row>}
      </dl>
      {run.status === "EN_CURSO" && <p className="text-muted-foreground">{run.queued ? "Empezará en cuanto el servidor quede libre, normalmente en un minuto." : "Se está leyendo la web. Los resultados salen al terminar."}</p>}
      {summary && run.status !== "CANCELADA" && (
        <p>
          {stopReasonText(summary.stopReason)} {absencesText(summary.absences)}
        </p>
      )}
      <RunErrors errors={run.errors} />
    </div>
  )
}

/** La lectura elegida en la lista; `run` null la cierra. */
export function RunDialog({ run, onClose, onChange }: { run: Run | null; onClose: () => void; onChange: () => Promise<void> }) {
  return (
    <Dialog open={run !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {run && (
          <>
            <DialogHeader>
              <DialogTitle>Lectura de {run.channel.name}</DialogTitle>
              <DialogDescription>Qué encontró y qué falló.</DialogDescription>
            </DialogHeader>
            <RunDetail run={run} />
            {run.status === "EN_CURSO" && (
              <Can permission="ejecuciones.lanzar">
                <CancelRun run={run} onChange={onChange} />
              </Can>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function CancelRun({ run, onChange }: { run: Pick<Run, "id">; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  return (
    <FormDialog
      title="¿Cancelar esta lectura?"
      description="Se detiene en unos segundos. Las ofertas que no se hayan visto no se dan por agotadas."
      submitLabel="Cancelar la lectura"
      successMessage="Lectura cancelada"
      destructive
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button variant="outline" className="w-fit">
          Cancelar la lectura
        </Button>
      }
      onSubmit={async () => {
        unwrapAction(await cancelRun(run.id))
        await onChange()
      }}
    />
  )
}
