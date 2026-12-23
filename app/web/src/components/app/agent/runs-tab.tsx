import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { CUBA } from "@/components/app/market/market-utils"
import { formatZonedDateTime } from "@/lib/date"
import type { AgentRun, AgentRunStatus } from "@/lib/api/autonomy-types"

export const runStatusLabel: Record<AgentRunStatus, string> = {
  QUEUED: "En cola",
  RUNNING: "En ejecución",
  COMPLETED: "Completada",
  FAILED: "Fallida",
  CANCELLED: "Cancelada",
  SKIPPED: "Omitida",
}

export const formatDate = (iso: string) => formatZonedDateTime(iso, CUBA)

export function RunsTab({ runs, selectedId }: { runs: AgentRun[]; selectedId?: string }) {
  if (runs.length === 0) {
    return <p className="text-sm text-muted-foreground">Aún no hay ejecuciones.</p>
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Objetivo</TableHead>
          <TableHead>Ventana</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead>Llamadas a Claude</TableHead>
          <TableHead>Tokens</TableHead>
          <TableHead>Fecha</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map((r) => (
          <TableRow key={r.id} data-state={r.id === selectedId ? "selected" : undefined}>
            <TableCell>
              <Link
                href={`/agent?tab=runs&run=${r.id}`}
                className="underline-offset-2 hover:underline"
                aria-current={r.id === selectedId ? "true" : undefined}
              >
                {r.goal?.title ?? "Ver detalle"}
              </Link>
            </TableCell>
            <TableCell>{r.window}</TableCell>
            <TableCell>
              <Badge variant={r.status === "FAILED" ? "destructive" : "outline"}>{runStatusLabel[r.status]}</Badge>
            </TableCell>
            <TableCell>{r.claudeCalls}</TableCell>
            <TableCell>{r.tokensUsed.toLocaleString("es-ES")}</TableCell>
            <TableCell>{formatDate(r.createdAt)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
