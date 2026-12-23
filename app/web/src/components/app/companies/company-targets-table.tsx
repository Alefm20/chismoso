"use client"

import { useMemo, useState } from "react"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"
import type { CompanyTargetListItem } from "@/lib/api/company-types"
import { COMPANY_COLUMNS, COMPANY_COLUMN_STORAGE_KEY, COMPANY_TABLE_ID } from "./columns"
import { CompanyDetailSheet, companyTypeLabel } from "./company-detail-sheet"
import { isHttpUrl } from "./prospect-research"
import {
  certaintyLabel,
  discoveredByLabel,
  relationshipLabel,
  statusLabel,
} from "./query"

const statusVariant = {
  NEW: "secondary",
  RESEARCHED: "outline",
  CONTACTED: "default",
  DISCARDED: "destructive",
} as const

const dateFormatter = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium" })

const linkClass = "text-primary underline-offset-4 hover:underline"

export function renderCompanyCell(columnId: string, target: CompanyTargetListItem) {
  const { company } = target
  switch (columnId) {
    case "name":
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Avatar size="sm">
            <AvatarFallback>{company.name.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <span className="truncate">{company.name}</span>
        </div>
      )
    case "relationship":
      return <Badge variant="outline">{relationshipLabel[target.relationship]}</Badge>
    case "type":
      return company.type ? companyTypeLabel[company.type] : "—"
    case "industry":
      return company.industry ?? "—"
    case "location":
      return [company.city, company.country].filter(Boolean).join(", ") || "—"
    case "size":
      return company.size ?? "—"
    case "technologies":
      return company.technologies.length === 0 ? (
        "—"
      ) : (
        <div className="flex flex-wrap gap-1">
          {company.technologies.slice(0, 3).map((tech) => (
            // Algunos valores vienen largos del scraping: se recortan y el texto
            // completo queda en el title.
            <Badge key={tech} variant="secondary" title={tech} className="max-w-40">
              <span className="truncate">{tech}</span>
            </Badge>
          ))}
          {company.technologies.length > 3 && (
            <span className="text-xs text-muted-foreground">
              +{company.technologies.length - 3}
            </span>
          )}
        </div>
      )
    case "certainty":
      return certaintyLabel[target.certainty]
    case "status":
      return <Badge variant={statusVariant[target.status]}>{statusLabel[target.status]}</Badge>
    case "score":
      if (target.score === null) return "—"
      return target.classification && target.scoreBreakdown
        ? `${Math.round(target.score)} · ${target.classification}`
        : Math.round(target.score)
    case "discoveredBy":
      return discoveredByLabel[target.discoveredBy]
    case "links": {
      // Solo http(s) llega a un href (los datos vienen de scraping).
      const website = isHttpUrl(company.website) ? company.website : null
      const linkedin = isHttpUrl(company.linkedinUrl) ? company.linkedinUrl : null
      return (
        <div className="flex gap-2 text-sm">
          {website && (
            <a href={website} target="_blank" rel="noopener noreferrer" className={linkClass}>
              Web
            </a>
          )}
          {linkedin && (
            <a href={linkedin} target="_blank" rel="noopener noreferrer" className={linkClass}>
              LinkedIn
            </a>
          )}
          {!website && !linkedin && "—"}
        </div>
      )
    }
    case "contacts":
      return company.contacts.length
    case "createdAt":
      return dateFormatter.format(new Date(target.createdAt))
    default:
      return null
  }
}

export function CompanyTargetsTable({
  targets,
  emptyMessage = "No hay empresas para los filtros seleccionados.",
  fill = false,
}: {
  targets: CompanyTargetListItem[]
  emptyMessage?: string
  /** Pantalla ajustada al alto: la tabla se lleva el alto libre (ver DataTable). */
  fill?: boolean
}) {
  // Un solo sheet para toda la tabla. Se guarda el id (no el objeto) para que,
  // tras revalidar, la ficha muestre la versión nueva de la fila. Al cerrar solo
  // cambia `open`: el contenido sigue montado y el sheet anima su salida.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const selected = targets.find((t) => t.id === selectedId) ?? null
  // Si tras revalidar la fila ya no está (p. ej. la excluye un filtro), se
  // olvida: así no se reabre sola si vuelve a aparecer.
  if (selectedId !== null && selected === null) {
    setSelectedId(null)
    setOpen(false)
  }

  function openDetail(id: string) {
    setSelectedId(id)
    setOpen(true)
  }

  const columns = useMemo<DataTableColumn<CompanyTargetListItem>[]>(
    () => [
      ...COMPANY_COLUMNS.map(
        (column): DataTableColumn<CompanyTargetListItem> => ({
          id: column.id,
          header: column.label,
          size: column.size,
          cell: ({ row }) => renderCompanyCell(column.id, row.original),
          meta: { defaultVisible: column.defaultVisible, fixed: column.fixed },
        }),
      ),
      {
        id: "detail",
        header: "Detalle",
        size: 120,
        enableHiding: false,
        cell: ({ row }) => (
          <Button
            variant="outline"
            size="sm"
            onClick={() => openDetail(row.original.id)}
            aria-label={`Ver detalle de ${row.original.company.name}`}
          >
            Ver detalle
          </Button>
        ),
      },
    ],
    [],
  )

  return (
    <>
      <DataTable
        tableId={COMPANY_TABLE_ID}
        columns={columns}
        data={targets}
        getRowId={(target) => target.id}
        legacyVisibilityKey={COMPANY_COLUMN_STORAGE_KEY}
        emptyMessage={emptyMessage}
        onRowClick={(target) => openDetail(target.id)}
        rowLabel={(target) => `Abrir detalle de ${target.company.name}`}
        fill={fill}
      />
      <CompanyDetailSheet
        target={selected}
        open={open && selected !== null}
        onOpenChange={setOpen}
      />
    </>
  )
}
