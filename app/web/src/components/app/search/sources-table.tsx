"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { JobSource } from "@/lib/api/search-types"
import { testSource, toggleSourceEnabled } from "@/server-actions/search"
import { Button } from "@/components/ui/button"
import {
  TRIGGER_ORDER,
  accessLabel,
  formatDateTime,
  healthLabel,
  healthVariant,
  pathLabel,
  purposeLabel,
  triggerLabel,
} from "./labels"

function SourceRow({ source }: { source: JobSource }) {
  const [isPending, startTransition] = useTransition()
  const [isTesting, startTesting] = useTransition()
  const testable = source.health !== "NO_CONNECTOR" && source.health !== "AGENT"

  function runTest() {
    startTesting(async () => {
      const result = await testSource(source.id)
      if ("ok" in result) {
        if (result.ok) toast.success(`${source.name} responde · ${result.results} resultados`)
        else toast.error(`${source.name}: ${result.error ?? healthLabel[result.health]}`)
      } else toast.error(result.error)
    })
  }

  return (
    <TableRow>
      <TableCell className="max-w-72 align-top whitespace-normal">
        <p className="font-medium">{source.name}</p>
        {source.termsNotes && (
          <p className="mt-0.5 text-xs whitespace-normal text-muted-foreground">
            {source.termsNotes}
          </p>
        )}
      </TableCell>
      <TableCell className="align-top">
        <Badge variant="outline">{pathLabel[source.path]}</Badge>
        {source.purposes.length > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            Para: {source.purposes.map((p) => purposeLabel[p]).join(", ")}
          </p>
        )}
      </TableCell>
      <TableCell className="align-top text-muted-foreground">
        {source.executor === "AGENT" ? "Agente (web)" : accessLabel[source.access]}
      </TableCell>
      <TableCell className="align-top">
        <div className="flex flex-wrap gap-1">
          {TRIGGER_ORDER.filter((t) => source.allowedTriggers.includes(t)).map((t) => (
            <Badge key={t} variant="secondary">
              {triggerLabel[t]}
            </Badge>
          ))}
        </div>
      </TableCell>
      <TableCell className="max-w-56 align-top whitespace-normal">
        <Badge variant={healthVariant[source.health]}>{healthLabel[source.health]}</Badge>
        {source.health === "UNAVAILABLE" && source.lastError && (
          <p className="mt-1 text-xs break-words text-destructive">{source.lastError}</p>
        )}
        {source.lastCheckedAt && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            Comprobada {formatDateTime(source.lastCheckedAt)}
          </p>
        )}
      </TableCell>
      <TableCell className="align-top">
        {testable && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Probar ${source.name}`}
            disabled={isTesting}
            onClick={runTest}
          >
            {isTesting ? "Probando…" : "Probar"}
          </Button>
        )}
      </TableCell>
      <TableCell className="align-top">
        <Switch
          aria-label={`${source.enabled ? "Desactivar" : "Activar"} ${source.name}`}
          checked={source.enabled}
          disabled={isPending}
          onCheckedChange={(checked) =>
            startTransition(async () => {
              const result = await toggleSourceEnabled(source.id, checked)
              if (result.error) toast.error(result.error)
              else toast.success(checked ? `${source.name} activada` : `${source.name} desactivada`)
            })
          }
        />
      </TableCell>
    </TableRow>
  )
}

// Catálogo de fuentes: dónde se puede buscar y con qué activadores. Una
// fuente desactivada no se usa en ninguna búsqueda, la lance quien la lance.
export function SourcesTable({ sources }: { sources: JobSource[] }) {
  if (sources.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no hay fuentes configuradas.</p>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Fuente</TableHead>
          <TableHead>Vía</TableHead>
          <TableHead>Acceso</TableHead>
          <TableHead>Activadores admitidos</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead>
            <span className="sr-only">Probar</span>
          </TableHead>
          <TableHead>Activa</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sources.map((source) => (
          <SourceRow key={source.id} source={source} />
        ))}
      </TableBody>
    </Table>
  )
}
