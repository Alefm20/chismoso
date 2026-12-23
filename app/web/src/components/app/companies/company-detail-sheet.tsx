"use client"

import { useEffect, useState, useTransition } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import type {
  CompanyRelationship,
  CompanyTargetDetail,
  CompanyTargetListItem,
  CompanyTargetStatus,
  CompanyType,
  Evidence,
} from "@/lib/api/company-types"
import { getCompanyTarget, updateCompanyTarget } from "@/server-actions/companies"
import { EnrichCompanyButton } from "./enrich-company-button"
import { CompanyContacts, ProspectResearch, isHttpUrl } from "./prospect-research"
import {
  certaintyLabel,
  discoveredByLabel,
  pathLabel,
  relationshipLabel,
  statusLabel,
} from "./query"

export const companyTypeLabel: Record<CompanyType, string> = {
  STARTUP: "Startup",
  AGENCY: "Agencia",
  SMB: "Pyme",
  ENTERPRISE: "Gran empresa",
  PUBLIC: "Sector público",
  NONPROFIT: "Sin ánimo de lucro",
  OTHER: "Otro",
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || "—"}</dd>
    </div>
  )
}

function TargetSelect<T extends string>({
  label,
  labels,
  value,
  onChange,
  disabled,
}: {
  label: string
  labels: Record<T, string>
  value: T
  onChange: (value: T) => void
  disabled: boolean
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <Select
        value={value}
        items={labels}
        disabled={disabled}
        onValueChange={(v) => v && v !== value && onChange(v as T)}
      >
        <SelectTrigger size="sm" aria-label={label} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(labels) as [T, string][]).map(([v, l]) => (
            <SelectItem key={v} value={v}>
              {l}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Ficha de una empresa.
 * - Sin `open`: modo autónomo de siempre, con su botón «Ver detalle» (lo usa el mapa).
 * - Con `open`/`onOpenChange`: controlada desde fuera (la tabla la abre al pulsar
 *   la fila); con `target` null no pinta nada. */
export function CompanyDetailSheet({
  target,
  open,
  onOpenChange,
}: {
  target: CompanyTargetListItem | null
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const controlled = open !== undefined
  const isOpen = (controlled ? open : ownOpen) && target !== null
  return (
    <Sheet
      open={isOpen}
      onOpenChange={(next) => {
        if (!controlled) setOwnOpen(next)
        onOpenChange?.(next)
      }}
    >
      {!controlled && target && (
        <SheetTrigger render={<Button variant="outline" size="sm" />}>Ver detalle</SheetTrigger>
      )}
      {target && <CompanyDetailContent key={target.id} target={target} open={isOpen} />}
    </Sheet>
  )
}

function CompanyDetailContent({ target, open }: { target: CompanyTargetListItem; open: boolean }) {
  const [isPending, startTransition] = useTransition()
  const { company } = target
  // La lista no trae evidencia: se pide el detalle al abrir la ficha
  // (el key por id la remonta al cambiar de empresa).
  const [evidence, setEvidence] = useState<Evidence[]>([])
  useEffect(() => {
    if (!open) return
    let cancelled = false
    getCompanyTarget(target.id).then((res) => {
      if (!cancelled && res.target) setEvidence((res.target as CompanyTargetDetail).evidence ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [target.id, open])

  function patch(change: { status?: CompanyTargetStatus; relationship?: CompanyRelationship }) {
    startTransition(async () => {
      const result = await updateCompanyTarget(target.id, change)
      if (result.error) toast.error(result.error)
      else toast.success(change.status ? "Estado actualizado" : "Relación actualizada")
    })
  }

  const location = formatCompanyLocation(company)

  return (
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{company.name}</SheetTitle>
          <SheetDescription>
            {company.website ?? company.domain ?? "Sin web registrada"}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 px-4 pb-6">
          <div className="grid grid-cols-2 gap-3">
            <TargetSelect
              label="Estado"
              labels={statusLabel}
              value={target.status}
              disabled={isPending}
              onChange={(status) => patch({ status })}
            />
            <TargetSelect
              label="Relación"
              labels={relationshipLabel}
              value={target.relationship}
              disabled={isPending}
              onChange={(relationship) => patch({ relationship })}
            />
          </div>

          <dl className="grid grid-cols-2 gap-3">
            <Field label="Tipo">{company.type ? companyTypeLabel[company.type] : null}</Field>
            <Field label="Sector">{company.industry}</Field>
            <Field label="Tamaño">{company.size ? `${company.size} empleados` : null}</Field>
            <Field label="Ubicación">{location}</Field>
            <Field label="Teléfono">{company.phone}</Field>
            <Field label="Encaje">{target.score !== null ? Math.round(target.score) : null}</Field>
            <Field label="Certeza">{certaintyLabel[target.certainty]}</Field>
            <Field label="Origen">
              {`${discoveredByLabel[target.discoveredBy]} · ${pathLabel[target.path]}`}
            </Field>
          </dl>

          <ProspectResearch target={target} evidence={evidence} />

          {company.description && <p className="text-sm">{company.description}</p>}
          {target.reason && (
            <p className="text-sm text-muted-foreground">Motivo: {target.reason}</p>
          )}

          {company.technologies.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {company.technologies.map((tech) => (
                <Badge key={tech} variant="secondary">
                  {tech}
                </Badge>
              ))}
            </div>
          )}

          <EnrichCompanyButton company={company} />

          <div className="flex gap-3 text-sm">
            {isHttpUrl(company.website) && (
              <a href={company.website} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline">
                Web
              </a>
            )}
            {isHttpUrl(company.linkedinUrl) && (
              <a href={company.linkedinUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-4 hover:underline">
                LinkedIn
              </a>
            )}
          </div>

          <CompanyContacts contacts={company.contacts} />

          <section className="space-y-2">
            <h3 className="text-sm font-medium">
              Señales de contratación ({company.hiringSignals.length})
            </h3>
            {company.hiringSignals.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin señales de contratación.</p>
            ) : (
              company.hiringSignals.map((signal) => (
                <div key={signal.id} className="rounded-lg border border-border p-2.5">
                  <div className="flex items-center justify-between">
                    <Badge variant="outline">{signal.type}</Badge>
                    <span className="text-xs text-muted-foreground">{signal.confidence}</span>
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground">{signal.excerpt}</p>
                </div>
              ))
            )}
          </section>
        </div>
      </SheetContent>
  )
}

function normalizePlace(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bcdmx\b/g, "ciudad de mexico")
    .replace(/\s+/g, " ")
    .trim()
}

// Ubicación sin repetir ciudad ni país si la dirección ya los contiene.
export function formatCompanyLocation(company: {
  address?: string | null
  city?: string | null
  country?: string | null
}) {
  const address = company.address?.trim() || null
  const normalizedAddress = address ? normalizePlace(address) : ""
  const extra = [company.city, company.country].filter(
    (part): part is string => Boolean(part?.trim()) && !normalizedAddress.includes(normalizePlace(part!)),
  )
  return [address, ...extra].filter(Boolean).join(", ")
}
