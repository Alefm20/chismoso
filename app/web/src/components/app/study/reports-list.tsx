"use client"
// Informes de mercado guardados. Los propone el asistente y los guarda una persona al confirmarlos.
import { useState } from "react"
import { XIcon } from "lucide-react"
import { SourceLink } from "@/components/ds/market/source-link"
import { DEFAULT_PAGE_SIZE, ListScreen } from "@/components/ds/screens/list-screen"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { Button } from "@/components/ui/button"
import type { DataTableColumn } from "@/components/ui/data-table"
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { ReportsPage, StudyReport } from "@/lib/api/study-types"
import { formatDay } from "@/lib/fx/rates"
import { getStudyReport, listStudyReports } from "@/server-actions/study"
import { cubaDay } from "@/components/app/market/market-utils"
import { StudyQuery } from "./study-parts"

type Report = ReportsPage["items"][number]
const periodText = (r: Report) => (r.periodFrom === r.periodTo ? formatDay(r.periodFrom) : `${formatDay(r.periodFrom)} a ${formatDay(r.periodTo)}`)
const marketText = (r: Report) => r.market?.name ?? "Todos los tipos"

const authorText = (r: Report) => r.author ?? (r.createdBy === "AGENTE" ? "El asistente" : "Una persona")

const COLUMNS: DataTableColumn<Report>[] = [
  { id: "title", header: "Informe", size: 300, meta: { fixed: true, align: "start" }, cell: ({ row }) => <span className="font-medium whitespace-normal">{row.original.title}</span> },
  { id: "market", header: "Tipo", size: 150, meta: { align: "start" }, cell: ({ row }) => marketText(row.original) },
  { id: "period", header: "Periodo", size: 220, meta: { align: "start" }, cell: ({ row }) => periodText(row.original) },
  { id: "author", header: "Guardado por", size: 160, meta: { align: "start" }, cell: ({ row }) => authorText(row.original) },
  { id: "created", header: "Guardado el", size: 140, meta: { align: "start" }, cell: ({ row }) => formatDay(cubaDay(row.original.createdAt)) },
]

function Figures({ figures }: { figures: StudyReport["figures"] }) {
  return (
    <Table aria-label="Cifras del informe">
      <TableHeader>
        <TableRow>
          <TableHead>Cifra</TableHead>
          <TableHead align="end">Valor</TableHead>
          <TableHead align="end">Ofertas</TableHead>
          <TableHead>Fecha</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {figures.map((f, i) => (
          <TableRow key={i}>
            <TableCell className="whitespace-normal">{f.label}</TableCell>
            <TableCell align="end" className="tabular-nums">
              {[f.value, f.unit].filter(Boolean).join(" ")}
            </TableCell>
            <TableCell align="end" className="tabular-nums">
              {f.offers ?? "Sin indicar"}
            </TableCell>
            <TableCell>{formatDay(f.day)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function ReportContent({ id, title }: { id: string; title: string }) {
  const query = useApiQuery(async () => unwrapAction(await getStudyReport(id)), [id])
  return (
    <>
      <SheetHeader className="flex-row items-start justify-between gap-2 border-b">
        <SheetTitle className="min-w-0 text-lg wrap-break-word">{title}</SheetTitle>
        <SheetClose render={<Button variant="ghost" size="icon-sm" aria-label="Cerrar" />}>
          <XIcon aria-hidden />
        </SheetClose>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        <StudyQuery query={query} label="el informe">
          {(r) => (
            <>
              <p className="text-sm text-muted-foreground">
                {marketText(r)} · {periodText(r)}. Habla de precios ofertados.
              </p>
              {/* Texto tal cual: puede citar páginas ajenas, así que nunca se interpreta. */}
              <p className="text-sm wrap-break-word whitespace-pre-wrap">{r.body}</p>
              {r.figures.length > 0 && (
                <InfoCard title="Cifras">
                  <Figures figures={r.figures} />
                </InfoCard>
              )}
              <InfoCard title="Fuentes">
                {r.sources.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Este informe no indica sus fuentes.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {r.sources.map((s, i) => (
                      <li key={i}>
                        <SourceLink name={s.title} href={s.url} date={s.date} />
                      </li>
                    ))}
                  </ul>
                )}
              </InfoCard>
            </>
          )}
        </StudyQuery>
      </div>
    </>
  )
}

/** `market` filtra; al cambiarlo hay que montarla de nuevo (`key`) para volver a la primera página. */
export function ReportsList({ market }: { market?: string }) {
  const [{ page, pageSize }, setList] = useState({ page: 1, pageSize: DEFAULT_PAGE_SIZE })
  const [open, setOpen] = useState<Report | null>(null)
  const query = useApiQuery(async () => unwrapAction(await listStudyReports({ page, pageSize, ...(market && { market }) })), [market, page, pageSize])
  return (
    <>
      <ListScreen<Report>
        columns={COLUMNS}
        tableId="estudio-informes"
        getRowId={(r) => r.id}
        rowLabel={(r) => r.title}
        onRowClick={setOpen}
        emptyMessage={market ? "No hay informes de este tipo de producto." : "Todavía no hay informes. Pídele uno al asistente: se guarda cuando lo confirmas."}
        itemLabel="informes"
        query={query}
        page={page}
        onQueryChange={setList}
      />
      <Sheet open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <SheetContent showCloseButton={false} className="gap-4 data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
          {open && <ReportContent key={open.id} id={open.id} title={open.title} />}
        </SheetContent>
      </Sheet>
    </>
  )
}
