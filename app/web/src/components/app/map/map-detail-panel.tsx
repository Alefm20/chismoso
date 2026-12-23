"use client"

import { useEffect, useState, useTransition } from "react"
import { Copy, ExternalLink, Mail, Radio, X } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type {
  CompanyMapPoint,
  CompanyTargetListItem,
  CompanyTargetStatus,
} from "@/lib/api/company-types"
import { getCompanyTarget, updateCompanyTarget } from "@/server-actions/companies"
import { CompanyDetailSheet, companyTypeLabel } from "../companies/company-detail-sheet"
import { EnrichCompanyButton } from "../companies/enrich-company-button"
import {
  certaintyLabel,
  discoveredByLabel,
  pathLabel,
  relationshipLabel,
  statusLabel,
} from "../companies/query"

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || "—"}</dd>
    </div>
  )
}

const signalTypeLabel: Record<string, string> = {
  VACANCY_WEB: "Vacante en su web",
  PUBLIC_ANNOUNCEMENT: "Anuncio público",
  GROWTH: "Crecimiento",
  NEW_PRODUCT: "Producto nuevo",
  DESCRIBED_TECH_NEED: "Necesidad técnica",
  OTHER: "Otra",
}

export function MapDetailPanel({
  id,
  point,
  tableHref,
  onClose,
  onChanged,
}: {
  id: string
  point: CompanyMapPoint | null
  tableHref: string
  onClose: () => void
  onChanged: () => void
}) {
  const [target, setTarget] = useState<CompanyTargetListItem | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const loading = loadedId !== id

  useEffect(() => {
    let cancelled = false
    getCompanyTarget(id).then((res) => {
      if (cancelled) return
      setTarget(res.target)
      setError(res.error)
      setLoadedId(id)
    })
    return () => {
      cancelled = true
    }
  }, [id])

  const detail = !loading && target?.id === id ? target : null
  const company = detail?.company
  const name = company?.name ?? point?.name ?? "Empresa"
  const location = company
    ? [company.address, company.city, company.country].filter(Boolean).join(", ")
    : [point?.city, point?.country].filter(Boolean).join(", ")
  const status = detail?.status ?? point?.status
  const score = detail ? detail.score : (point?.score ?? null)

  function changeStatus(next: CompanyTargetStatus) {
    startTransition(async () => {
      const result = await updateCompanyTarget(id, { status: next })
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Estado actualizado")
      setTarget((t) => (t ? { ...t, status: next } : t))
      onChanged()
    })
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(location)
      toast.success("Dirección copiada")
    } catch {
      toast.error("No se pudo copiar")
    }
  }

  return (
    <aside aria-label={`Detalle de ${name}`} className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex items-start justify-between gap-2 border-b border-border p-4">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold">{name}</h2>
          <p className="truncate text-xs text-muted-foreground">{location || "Sin dirección"}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Cerrar detalle" onClick={onClose}>
          <X />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-3 border-b border-border p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">Encaje: {score !== null ? Math.round(score) : "—"}</Badge>
            {(detail?.relationship ?? point?.relationship) && (
              <Badge variant="outline">{relationshipLabel[(detail?.relationship ?? point!.relationship)]}</Badge>
            )}
            {(company?.industry ?? point?.industry) && (
              <Badge variant="secondary">{company?.industry ?? point?.industry}</Badge>
            )}
          </div>
          {status && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Estado</p>
              <Select
                value={status}
                items={statusLabel}
                disabled={isPending || loading}
                onValueChange={(v) => v && v !== status && changeStatus(v as CompanyTargetStatus)}
              >
                <SelectTrigger size="sm" aria-label="Estado" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(statusLabel).map(([v, l]) => (
                    <SelectItem key={v} value={v}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {company?.website && (
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={company.website} target="_blank" rel="noopener noreferrer" />}>
                <ExternalLink /> Web
              </Button>
            )}
            {location && (
              <Button variant="outline" size="sm" onClick={copyAddress}>
                <Copy /> Copiar dirección
              </Button>
            )}
            <Button variant="outline" size="sm" nativeButton={false} render={<a href={tableHref} />}>
              Ver en tabla
            </Button>
          </div>
        </div>

        {error ? (
          <p role="alert" className="m-4 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            No se pudo cargar el detalle: {error}
          </p>
        ) : !detail || !company ? (
          <div className="space-y-3 p-4" aria-busy="true">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <Tabs defaultValue="summary" className="p-4">
            <TabsList className="w-full">
              <TabsTrigger value="summary">Resumen</TabsTrigger>
              <TabsTrigger value="contacts">Contactos ({company.contacts.length})</TabsTrigger>
              <TabsTrigger value="signals">Señales ({company.hiringSignals.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="summary" className="space-y-4 pt-2">
              <dl className="grid grid-cols-2 gap-3">
                <Field label="Tipo">{company.type ? companyTypeLabel[company.type] : null}</Field>
                <Field label="Tamaño">{company.size ? `${company.size} empleados` : null}</Field>
                <Field label="Teléfono">{company.phone}</Field>
                <Field label="Certeza">{certaintyLabel[detail.certainty]}</Field>
                <Field label="Origen">{`${discoveredByLabel[detail.discoveredBy]} · ${pathLabel[detail.path]}`}</Field>
                <Field label="Prioridad">{String(detail.priority)}</Field>
              </dl>
              {company.description && <p className="text-sm">{company.description}</p>}
              {detail.reason && <p className="text-sm text-muted-foreground">Motivo: {detail.reason}</p>}
              {company.technologies.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {company.technologies.map((tech) => (
                    <Badge key={tech} variant="secondary">
                      {tech}
                    </Badge>
                  ))}
                </div>
              )}
              {company.linkedinUrl && (
                <a href={company.linkedinUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline-offset-4 hover:underline">
                  LinkedIn
                </a>
              )}
              <EnrichCompanyButton company={company} />
              <CompanyDetailSheet target={detail} />
            </TabsContent>

            <TabsContent value="contacts" className="space-y-2 pt-2">
              {company.contacts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin canales de contacto.</p>
              ) : (
                company.contacts.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{c.personName ?? c.value}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[c.role, c.personName ? c.value : null].filter(Boolean).join(" · ") || c.type}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge variant="outline">{c.type}</Badge>
                      {c.type === "EMAIL" && (
                        <Button variant="ghost" size="icon" aria-label={`Escribir a ${c.value}`} nativeButton={false} render={<a href={`mailto:${c.value}`} />}>
                          <Mail />
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </TabsContent>

            <TabsContent value="signals" className="space-y-2 pt-2">
              {company.hiringSignals.length === 0 ? (
                <p className="text-sm text-muted-foreground">Sin señales de contratación.</p>
              ) : (
                company.hiringSignals.map((s) => (
                  <div key={s.id} className="rounded-lg border border-border p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="outline">
                        <Radio className="size-3" aria-hidden /> {signalTypeLabel[s.type] ?? s.type}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {new Date(s.date).toLocaleDateString("es-ES")} · confianza {s.confidence.toLowerCase()}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm text-muted-foreground">{s.excerpt}</p>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs text-primary underline-offset-4 hover:underline">
                      Ver fuente
                    </a>
                  </div>
                ))
              )}
            </TabsContent>
          </Tabs>
        )}
      </div>
    </aside>
  )
}
