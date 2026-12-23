"use client"

import { useState } from "react"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { BackgroundTask, BackgroundTaskStatus } from "@/lib/api/agent-types"
import { Reveal } from "@/components/ui/reveal"

// Filas escalonadas; el retardo se topa para que listas largas no tarden.
const rowDelay = (i: number) => Math.min(i, 12) * 0.03

const statusLabel: Record<BackgroundTaskStatus, string> = {
  QUEUED: "En cola",
  RUNNING: "En ejecución",
  COMPLETED: "Completada",
  FAILED: "Fallida",
  PAUSED: "Pausada",
  CANCELLED: "Cancelada",
}

const statusVariant: Record<BackgroundTaskStatus, "default" | "secondary" | "destructive" | "outline"> = {
  QUEUED: "outline",
  RUNNING: "secondary",
  COMPLETED: "default",
  FAILED: "destructive",
  PAUSED: "outline",
  CANCELLED: "outline",
}

export function TasksTable({ tasks }: { tasks: BackgroundTask[] }) {
  const [statusFilter, setStatusFilter] = useState("")
  const filtered = statusFilter ? tasks.filter((t) => t.status === statusFilter) : tasks

  return (
    <div className="space-y-3">
      <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value ?? "")}>
        <SelectTrigger size="sm">
          <SelectValue placeholder="Estado" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="">Todos los estados</SelectItem>
          {Object.entries(statusLabel).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay tareas para este filtro.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tipo</TableHead>
              <TableHead>Ejecutor</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Intentos</TableHead>
              <TableHead>Progreso</TableHead>
              <TableHead>Creada</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((task, i) => (
              <Reveal as="tr" key={task.id} delay={rowDelay(i)} className="border-b transition-colors hover:bg-muted/50">
                <TableCell className="font-medium">{task.type}</TableCell>
                <TableCell>
                  <Badge variant="outline">{task.executor}</Badge>
                </TableCell>
                <TableCell>
                  {task.error ? (
                    <Tooltip>
                      <TooltipTrigger
                        render={<Badge variant={statusVariant[task.status]} />}
                      >
                        {statusLabel[task.status]}
                      </TooltipTrigger>
                      <TooltipContent>{task.error}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <Badge variant={statusVariant[task.status]}>{statusLabel[task.status]}</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {task.attempts}/{task.maxAttempts}
                </TableCell>
                <TableCell>{task.progress !== null ? `${task.progress}%` : "—"}</TableCell>
                <TableCell className="text-muted-foreground">
                  {new Date(task.createdAt).toLocaleString("es-ES")}
                </TableCell>
              </Reveal>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
