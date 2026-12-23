import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import type { ScoringConfig } from "@/lib/api/scoring-types"

export function VersionHistoryTable({ versions }: { versions: ScoringConfig[] }) {
  if (versions.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no hay versiones.</p>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Versión</TableHead>
          <TableHead>Creada</TableHead>
          <TableHead>Criterios</TableHead>
          <TableHead>Umbral</TableHead>
          <TableHead>Estado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {versions.map((version) => (
          <TableRow key={version.id}>
            <TableCell className="font-medium">v{version.version}</TableCell>
            <TableCell className="text-muted-foreground">
              {new Date(version.createdAt).toLocaleDateString("es-ES")}
            </TableCell>
            <TableCell>{version.criteria.length}</TableCell>
            <TableCell>{version.threshold}</TableCell>
            <TableCell>
              <Badge variant={version.active ? "default" : "outline"}>
                {version.active ? "Activa" : "Histórica"}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
