"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import type { JobOpportunity, OpportunityAssessment } from "@/lib/api/opportunity-types"
import { createOpportunityAssessment, verifyOpportunity } from "@/server-actions/opportunities"
import { ColumnVisibilityMenu, useColumnVisibility } from "./column-visibility-menu"
import { OPPORTUNITY_COLUMNS } from "./columns"

const certaintyVariant: Record<JobOpportunity["certainty"], "default" | "secondary" | "destructive"> = {
  VERIFIED_VACANCY: "default",
  OUTDATED: "destructive",
  INSUFFICIENT_INFO: "secondary",
}

const certaintyLabel: Record<JobOpportunity["certainty"], string> = {
  VERIFIED_VACANCY: "Vigente verificada",
  OUTDATED: "Desactualizada",
  INSUFFICIENT_INFO: "Información insuficiente",
}

const lifecycleLabel: Record<JobOpportunity["lifecycle"], string> = {
  DETECTED: "Detectada",
  NORMALIZED: "Normalizada",
  VERIFIED_ACTIVE: "Verificada activa",
  OUTDATED: "Desactualizada",
  DUPLICATE: "Duplicada",
}

function AssessmentCell({
  opportunityId,
  assessment,
}: {
  opportunityId: string
  assessment: OpportunityAssessment | undefined
}) {
  const [isPending, startTransition] = useTransition()

  if (!assessment) {
    return (
      <Button
        variant="outline"
        size="sm"
        disabled={isPending}
        onClick={() =>
          startTransition(async () => {
            const result = await createOpportunityAssessment(opportunityId)
            if (result.error) toast.error(result.error)
            else toast.success("Encaje evaluado")
          })
        }
      >
        {isPending ? "Evaluando…" : "Evaluar"}
      </Button>
    )
  }

  return (
    <Sheet>
      <SheetTrigger
        render={<Button variant="ghost" size="sm" className="gap-1.5" />}
      >
        <Badge variant={assessment.disqualified ? "destructive" : "default"}>
          {assessment.score}
        </Badge>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Encaje · {assessment.score} puntos</SheetTitle>
          <SheetDescription>
            {assessment.disqualified
              ? "Descalificada por un criterio excluyente"
              : "Puntuación determinista por criterios configurados"}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4">
          <div className="space-y-1.5">
            {assessment.breakdown.map((item) => (
              <div key={item.key} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{item.label}</span>
                <span className="font-medium">{item.score}</span>
              </div>
            ))}
          </div>
          {assessment.explanation ? (
            <p className="text-sm text-muted-foreground">{assessment.explanation}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Todavía sin explicación del agente.
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function OpportunityActionsCell({ opportunityId }: { opportunityId: string }) {
  const [isPending, startTransition] = useTransition()

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          const result = await verifyOpportunity(opportunityId)
          if (result.error) toast.error(result.error)
          else toast.success("Oportunidad verificada")
        })
      }
    >
      Verificar
    </Button>
  )
}

function renderOpportunityCell(
  columnId: string,
  opportunity: JobOpportunity,
  assessment: OpportunityAssessment | undefined,
) {
  switch (columnId) {
    case "title":
      return opportunity.title
    case "company":
      return opportunity.company.name
    case "certainty":
      return (
        <Badge variant={certaintyVariant[opportunity.certainty]}>
          {certaintyLabel[opportunity.certainty]}
        </Badge>
      )
    case "lifecycle":
      return <Badge variant="outline">{lifecycleLabel[opportunity.lifecycle]}</Badge>
    case "modality":
      return opportunity.modality ?? opportunity.location ?? "—"
    case "source":
      return opportunity.source.name
    case "originalUrl":
      return (
        <a
          href={opportunity.originalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          Ver publicación
        </a>
      )
    case "assessment":
      return <AssessmentCell opportunityId={opportunity.id} assessment={assessment} />
    case "actions":
      return <OpportunityActionsCell opportunityId={opportunity.id} />
    default:
      return null
  }
}

export function OpportunitiesTable({
  opportunities,
  assessmentsByOpportunityId,
}: {
  opportunities: JobOpportunity[]
  assessmentsByOpportunityId: Map<string, OpportunityAssessment>
}) {
  const { visibility, toggle } = useColumnVisibility()
  const visibleColumns = OPPORTUNITY_COLUMNS.filter(
    (column) => visibility[column.id] ?? column.defaultVisible,
  )

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <ColumnVisibilityMenu visibility={visibility} onToggle={toggle} />
      </div>

      {opportunities.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No hay oportunidades para los filtros seleccionados.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {visibleColumns.map((column) => (
                <TableHead
                  key={column.id}
                  className={column.id === "actions" ? "text-right" : undefined}
                >
                  {column.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {opportunities.map((opportunity) => (
              <TableRow key={opportunity.id}>
                {visibleColumns.map((column) => (
                  <TableCell
                    key={column.id}
                    className={
                      column.id === "title"
                        ? "font-medium"
                        : column.id === "actions"
                          ? "text-right"
                          : undefined
                    }
                  >
                    {renderOpportunityCell(
                      column.id,
                      opportunity,
                      assessmentsByOpportunityId.get(opportunity.id),
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
