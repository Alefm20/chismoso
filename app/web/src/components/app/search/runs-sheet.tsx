"use client"

import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import type { DiscoveryRun, SearchDefinition } from "@/lib/api/search-types"
import { listSearchRuns } from "@/server-actions/search"
import { formatDateTime, runStatusLabel, runStatusVariant, triggerLabel } from "./labels"

function errorText(run: DiscoveryRun): string | null {
  const message = run.errors?.message
  return typeof message === "string" ? message : run.errors ? JSON.stringify(run.errors) : null
}

export function RunsSheet({ definition }: { definition: SearchDefinition }) {
  const [runs, setRuns] = useState<DiscoveryRun[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  async function loadRuns() {
    setIsLoading(true)
    setError(null)
    const result = await listSearchRuns(definition.id)
    if (result.error) setError(result.error)
    else setRuns(result.data)
    setIsLoading(false)
  }

  return (
    <Sheet onOpenChange={(open) => open && loadRuns()}>
      <SheetTrigger render={<Button variant="outline" size="sm" />}>Ejecuciones</SheetTrigger>
      <SheetContent className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Ejecuciones · {definition.name}</SheetTitle>
          <SheetDescription>Una por fuente consultada, la más reciente primero.</SheetDescription>
        </SheetHeader>
        <div className="space-y-2 px-4 pb-4">
          {isLoading && <p className="text-sm text-muted-foreground">Cargando…</p>}
          {error && (
            <div role="alert" className="space-y-2 text-sm text-destructive">
              <p>No se pudieron cargar las ejecuciones: {error}</p>
              <Button variant="outline" size="sm" onClick={loadRuns}>
                Reintentar
              </Button>
            </div>
          )}
          {!isLoading && !error && runs?.length === 0 && (
            <p className="text-sm text-muted-foreground">Todavía no hay ejecuciones.</p>
          )}
          {!isLoading &&
            runs?.map((run) => {
              const message = errorText(run)
              return (
                <div key={run.id} className="space-y-1.5 rounded-lg border border-border p-2.5 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{run.source?.name ?? "Fuente"}</span>
                    <Badge variant={runStatusVariant[run.status]}>{runStatusLabel[run.status]}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(run.startedAt)} · {triggerLabel[run.trigger]}
                  </p>
                  {run.status === "NO_CONNECTOR" ? (
                    <p className="text-xs text-muted-foreground">
                      Esta fuente todavía no tiene conector: no se consultó.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="default">{run.newCount} nuevas</Badge>
                      <Badge variant="secondary">{run.updatedCount} actualizadas</Badge>
                      <Badge variant="outline">{run.duplicateCount} duplicadas</Badge>
                      {run.errorCount > 0 && (
                        <Badge variant="destructive">{run.errorCount} errores</Badge>
                      )}
                    </div>
                  )}
                  {message && <p className="text-xs break-words text-destructive">{message}</p>}
                </div>
              )
            })}
        </div>
      </SheetContent>
    </Sheet>
  )
}
