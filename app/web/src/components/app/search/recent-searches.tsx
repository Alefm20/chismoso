"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { JobSource, SearchDefinition } from "@/lib/api/search-types"
import { launchSearch, toggleDefinitionActive } from "@/server-actions/search"
import {
  TRIGGER_ORDER,
  formatDateTime,
  frequencyLabel,
  pathLabel,
  purposeLabel,
  runStatusLabel,
  triggerLabel,
} from "./labels"
import { DeleteSearchDialog } from "./delete-search-dialog"
import { RunsSheet } from "./runs-sheet"
import { SearchForm } from "./search-form"
import { notifySearchLaunched } from "@/components/app/search-activity/search-activity-tray"

export function NewSearchDialog({ sources }: { sources: JobSource[] }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>Nueva búsqueda</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Nueva búsqueda</DialogTitle>
          <DialogDescription>
            Elige dónde buscar, con qué criterios y quién puede lanzarla.
          </DialogDescription>
        </DialogHeader>
        {open && <SearchForm sources={sources} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function EditSearchDialog({ definition, sources }: { definition: SearchDefinition; sources: JobSource[] }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>Editar</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Editar búsqueda</DialogTitle>
          <DialogDescription>Criterios, activadores y programación.</DialogDescription>
        </DialogHeader>
        {open && <SearchForm sources={sources} initial={definition} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function SearchRow({ definition, sources }: { definition: SearchDefinition; sources: JobSource[] }) {
  const [isPending, startTransition] = useTransition()
  const criteria = [...definition.terms, ...definition.technologies, ...definition.zones]
  const canRepeat = definition.active && definition.triggers.includes("MANUAL")
  const lastRun = definition.lastRun

  return (
    <TableRow>
      <TableCell className="max-w-72 align-top whitespace-normal">
        <p className="font-medium break-words">
          {definition.name}
          {definition.purpose && (
            <Badge variant="secondary" className="ml-2 align-middle">
              {purposeLabel[definition.purpose]}
            </Badge>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          {pathLabel[definition.path]} · {definition.sources.map((s) => s.source.name).join(", ")}
        </p>
        {criteria.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {criteria.slice(0, 6).map((c) => (
              <Badge key={c} variant="outline" className="font-normal">
                {c}
              </Badge>
            ))}
            {criteria.length > 6 && (
              <span className="text-xs text-muted-foreground">+{criteria.length - 6}</span>
            )}
          </div>
        )}
      </TableCell>
      <TableCell className="align-top">
        <div className="flex flex-wrap gap-1">
          {TRIGGER_ORDER.filter((t) => definition.triggers.includes(t)).map((t) => (
            <Badge key={t} variant="secondary">
              {t === "SCHEDULED" && definition.frequency
                ? `${triggerLabel[t]} · ${frequencyLabel[definition.frequency]}`
                : triggerLabel[t]}
            </Badge>
          ))}
        </div>
        {definition.active && definition.nextRunAt && (
          <p className="mt-1 text-xs text-muted-foreground">
            Próxima: {formatDateTime(definition.nextRunAt)}
          </p>
        )}
      </TableCell>
      <TableCell className="align-top text-sm">
        {lastRun ? (
          <>
            <p>{formatDateTime(lastRun.startedAt)}</p>
            <p className="text-xs text-muted-foreground">
              {triggerLabel[lastRun.trigger]} · {runStatusLabel[lastRun.status]}
              {lastRun.status !== "NO_CONNECTOR" && ` · ${lastRun.newCount} nuevas`}
            </p>
          </>
        ) : (
          <span className="text-muted-foreground">Nunca</span>
        )}
      </TableCell>
      <TableCell className="align-top">
        <Switch
          aria-label={`${definition.active ? "Desactivar" : "Activar"} ${definition.name}`}
          checked={definition.active}
          disabled={isPending}
          onCheckedChange={(checked) =>
            startTransition(async () => {
              const result = await toggleDefinitionActive(definition.id, checked)
              if (result.error) toast.error(result.error)
            })
          }
        />
      </TableCell>
      <TableCell className="text-right align-top">
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button
            variant="outline"
            size="sm"
            disabled={isPending || !canRepeat}
            title={
              canRepeat
                ? undefined
                : definition.active
                  ? "Esta búsqueda no tiene el activador Manual"
                  : "Activa la búsqueda para lanzarla"
            }
            onClick={() =>
              startTransition(async () => {
                const result = await launchSearch(definition.id)
                if (result.error) toast.error(result.error)
                else notifySearchLaunched()
              })
            }
          >
            Lanzar
          </Button>
          <EditSearchDialog definition={definition} sources={sources} />
          <RunsSheet definition={definition} />
          <DeleteSearchDialog definition={definition} />
        </div>
      </TableCell>
    </TableRow>
  )
}

// Historial de búsquedas: cada una se definió al lanzarla (modal) y aquí se
// puede repetir, programar/editar, desactivar o revisar sus ejecuciones.
export function RecentSearches({
  definitions,
  sources,
}: {
  definitions: SearchDefinition[]
  sources: JobSource[]
}) {
  if (definitions.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Todavía no hay búsquedas. Crea una con «Nueva búsqueda»; el agente también las verá aquí.
      </p>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Búsqueda</TableHead>
          <TableHead>Activadores</TableHead>
          <TableHead>Última ejecución</TableHead>
          <TableHead>Activa</TableHead>
          <TableHead className="text-right">Acciones</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {definitions.map((definition) => (
          <SearchRow key={definition.id} definition={definition} sources={sources} />
        ))}
      </TableBody>
    </Table>
  )
}
