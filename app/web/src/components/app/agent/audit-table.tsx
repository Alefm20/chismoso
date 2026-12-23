import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { AuditEvent } from "@/lib/api/agent-types"
import { Reveal } from "@/components/ui/reveal"

// Filas escalonadas; el retardo se topa para que listas largas no tarden.
const rowDelay = (i: number) => Math.min(i, 12) * 0.03

const actorLabel: Record<AuditEvent["actorType"], string> = {
  PERSON: "Persona",
  AGENT: "Agente",
  SYSTEM: "Sistema",
}

export function AuditTable({ events }: { events: AuditEvent[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no hay eventos de auditoría.</p>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Acción</TableHead>
          <TableHead>Actor</TableHead>
          <TableHead>Entidad</TableHead>
          <TableHead>Fecha</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {events.map((event, i) => (
          <Reveal as="tr" key={event.id} delay={rowDelay(i)} className="border-b transition-colors hover:bg-muted/50">
            <TableCell className="font-medium">{event.action}</TableCell>
            <TableCell>
              <Badge variant="outline">{actorLabel[event.actorType]}</Badge>
            </TableCell>
            <TableCell className="text-muted-foreground">
              {event.entityType} · {event.entityId.slice(0, 8)}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {new Date(event.occurredAt).toLocaleString("es-ES")}
            </TableCell>
          </Reveal>
        ))}
      </TableBody>
    </Table>
  )
}
