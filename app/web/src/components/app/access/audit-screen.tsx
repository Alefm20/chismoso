"use client"
// Registro de auditoría: quién hizo qué y cuándo, con filtros y el antes y el después.
import { useCallback, useMemo, useState } from "react"
import { DateRange, isValidRange, type DateRangeValue } from "@/components/ds/forms/date-range"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { DEFAULT_PAGE_SIZE, ListScreen, type ListQuery } from "@/components/ds/screens/list-screen"
import { Badge } from "@/components/ui/badge"
import type { DataTableColumn } from "@/components/ui/data-table"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import type { AuditEntry, AuditFilters } from "@/lib/api/access-types"
import { unwrapAction } from "@/lib/api/api-errors"
import { formatZonedDateTime, zonedToIso } from "@/lib/date"
import { listAudit, listUsers } from "@/server-actions/access"
import { ACTION_LABEL, ACTOR_LABEL, changesOf, ENTITY_LABEL, ORIGIN_LABEL } from "./audit-labels"

const TZ = "America/Havana"
const NO_RANGE: DateRangeValue = { from: "", to: "" }
const START: ListQuery = { filters: { q: "" }, page: 1, pageSize: DEFAULT_PAGE_SIZE }
const options = (map: Record<string, string>) => Object.entries(map).map(([value, label]) => ({ value, label }))
const actionOf = (e: AuditEntry) => ACTION_LABEL[e.action] ?? e.action

/** Días completos de Cuba. */
export function rangeQuery(range: DateRangeValue): Pick<AuditFilters, "from" | "to"> {
  if (!isValidRange(range)) return {}
  const from = range.from && zonedToIso(`${range.from}T00:00`, TZ)
  const lastMinute = range.to && zonedToIso(`${range.to}T23:59`, TZ)
  return { ...(from ? { from } : {}), ...(lastMinute ? { to: new Date(Date.parse(lastMinute) + 59_999).toISOString() } : {}) }
}

export function AuditScreen() {
  const { can } = usePermissions()
  const seesUsers = can("usuarios.ver")
  const [q, setQ] = useState<ListQuery>(START)
  const [range, setRange] = useState<DateRangeValue>(NO_RANGE)
  const [open, setOpen] = useState<AuditEntry | null>(null)
  const people = useApiQuery(async () => (seesUsers ? unwrapAction(await listUsers()).members : []), [seesUsers])
  const audit = useApiQuery(async () => {
    const { action, origin, userId } = q.filters
    return unwrapAction(
      await listAudit({
        page: q.page,
        pageSize: q.pageSize,
        ...(action ? { action } : {}),
        ...(origin ? { origin: origin as AuditFilters["origin"] } : {}),
        ...(userId ? { userId } : {}),
        ...rangeQuery(range),
      }),
    )
  }, [q, range])

  const names = useMemo(() => new Map((people.data ?? []).map((m) => [m.userId, m.name ?? m.email])), [people.data])
  const who = useCallback((e: AuditEntry) => (e.actorType === "PERSON" ? (names.get(e.actorId ?? "") ?? "Una persona") : ACTOR_LABEL[e.actorType]), [names])

  const columns = useMemo<DataTableColumn<AuditEntry>[]>(
    () => [
      { id: "when", header: "Cuándo", meta: { fixed: true, align: "start" }, cell: ({ row }) => formatZonedDateTime(row.original.occurredAt, TZ) },
      { id: "who", header: "Quién", meta: { align: "start" }, cell: ({ row }) => who(row.original) },
      { id: "action", header: "Qué", size: 240, meta: { align: "start" }, cell: ({ row }) => <span className="font-medium">{actionOf(row.original)}</span> },
      { id: "entity", header: "Sobre", meta: { align: "start" }, cell: ({ row }) => ENTITY_LABEL[row.original.entityType] ?? row.original.entityType },
      { id: "origin", header: "Desde", cell: ({ row }) => (row.original.origin ? <Badge variant="outline">{ORIGIN_LABEL[row.original.origin]}</Badge> : "—") },
    ],
    [who],
  )

  return (
    <>
      <ListScreen<AuditEntry>
        title="Auditoría"
        description="Quién hizo qué y cuándo. Abre una línea para ver qué cambió. Las horas son de Cuba."
        tableId="auditoria"
        columns={columns}
        query={audit}
        onQueryChange={setQ}
        getRowId={(e) => e.id}
        rowLabel={(e) => `${actionOf(e)}, ${formatZonedDateTime(e.occurredAt, TZ)}`}
        onRowClick={setOpen}
        itemLabel="registros"
        emptyMessage="No hay nada registrado con estos filtros."
        filters={{
          selects: [
            { id: "action", label: "Qué", options: options(ACTION_LABEL) },
            ...(names.size ? [{ id: "userId", label: "Persona", options: [...names].map(([value, label]) => ({ value, label })) }] : []),
            { id: "origin", label: "Desde", options: options(ORIGIN_LABEL) },
          ],
          more: (
            <DateRange
              label="Fechas"
              value={range}
              onChange={(next) => {
                setRange(next)
                setQ((prev) => ({ ...prev, page: 1 }))
              }}
            />
          ),
          moreCount: range.from || range.to ? 1 : 0,
          onClear: () => setRange(NO_RANGE),
        }}
        page={q.page}
      />
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">{open && <EntryDetail entry={open} who={who(open)} />}</DialogContent>
      </Dialog>
    </>
  )
}

function EntryDetail({ entry, who }: { entry: AuditEntry; who: string }) {
  const changes = changesOf(entry.before, entry.after)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{actionOf(entry)}</DialogTitle>
        <DialogDescription>
          {who} · {formatZonedDateTime(entry.occurredAt, TZ)}
          {entry.ip ? ` · desde ${entry.ip}` : ""}
        </DialogDescription>
      </DialogHeader>
      {changes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Este registro no guarda datos de antes y después.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Dato</TableHead>
              <TableHead>Antes</TableHead>
              <TableHead>Después</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {changes.map((c) => (
              <TableRow key={c.key}>
                <TableCell className="font-medium">{c.label}</TableCell>
                <TableCell className="whitespace-normal break-words">{c.before}</TableCell>
                <TableCell className="whitespace-normal break-words">{c.after}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  )
}
