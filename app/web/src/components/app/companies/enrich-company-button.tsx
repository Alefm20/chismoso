"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Globe, Loader2, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type {
  AgentEnrichmentResult,
  CompanyEnrichment,
  CompanyEnrichmentMode,
  CompanyEnrichmentResult,
} from "@/lib/api/company-types"
import {
  enrichCompany,
  getCompanyEnrichment,
  getLatestCompanyEnrichment,
} from "@/server-actions/company-enrichment"
import { MAX_POLL_FAILURES, pollDelay } from "./new-search-dialog"
import { isHttpUrl } from "./prospect-research"

const fieldLabel: Record<string, string> = {
  description: "Descripción",
  technologies: "Tecnologías",
  industry: "Sector",
  phone: "Teléfono",
  linkedinUrl: "LinkedIn",
  size: "Tamaño",
  address: "Dirección",
  city: "Ciudad",
  website: "Web",
}

const linkClass = "text-primary underline-offset-4 hover:underline break-all"

function isAgentResult(
  r: CompanyEnrichmentResult | AgentEnrichmentResult,
): r is AgentEnrichmentResult {
  return "mode" in r && r.mode === "AGENT"
}

function showValue(v: string | string[] | null) {
  if (v === null || (Array.isArray(v) && v.length === 0) || v === "") return "—"
  return Array.isArray(v) ? v.join(", ") : v
}

function SourceLink({ url }: { url: string | null }) {
  if (!isHttpUrl(url)) return null
  return (
    <>
      {" "}
      (<a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
        fuente
      </a>)
    </>
  )
}

function AgentSummary({ r }: { r: AgentEnrichmentResult }) {
  const warnings = r.discarded.length + r.blocked.length + r.errors.length
  return (
    <div role="status" className="space-y-2 rounded-lg border border-border p-2.5 text-sm">
      {r.summary && <p>{r.summary}</p>}
      {r.changes.length === 0 && r.contactsAdded.length === 0 && r.hiringSignalsAdded.length === 0 && (
        <p className="text-muted-foreground">No se encontró nada nuevo.</p>
      )}
      {r.changes.length > 0 && (
        <ul className="space-y-0.5">
          {r.changes.map((c, i) => (
            <li key={`${c.field}-${i}`}>
              {fieldLabel[c.field] ?? c.field}: {showValue(c.before)} → {showValue(c.after)}
              <SourceLink url={c.sourceUrl} />
            </li>
          ))}
        </ul>
      )}
      {r.contactsAdded.length > 0 && (
        <p>Contactos: {r.contactsAdded.map((c) => c.value).join(", ")}</p>
      )}
      {r.hiringSignalsAdded.length > 0 && (
        <p>{plural(r.hiringSignalsAdded.length, "señal de contratación", "señales de contratación")}</p>
      )}
      {r.pagesVisited.length < 2 && (
        <p className="text-xs text-muted-foreground">
          {`Investigación superficial: solo se leyó ${plural(r.pagesVisited.length, "página", "páginas")}`}
        </p>
      )}
      <details>
        <summary className="cursor-pointer text-muted-foreground">
          {plural(r.pagesVisited.length, "página consultada", "páginas consultadas")}
          {r.searchResults && ` · ${plural(r.searchResults.length, "resultado de búsqueda", "resultados de búsqueda")}`}
        </summary>
        <ul className="mt-1 space-y-0.5 text-xs">
          {r.pagesVisited.map((url) => (
            <li key={url}>
              {isHttpUrl(url) ? (
                <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {url}
                </a>
              ) : (
                url
              )}
            </li>
          ))}
        </ul>
      </details>
      {warnings > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground">Avisos ({warnings})</summary>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {r.discarded.map((d, i) => (
              <li key={`d-${i}`}>
                Descartado {d.key}: {d.reason}
                <SourceLink url={d.url} />
              </li>
            ))}
            {r.blocked.map((b, i) => (
              <li key={`b-${i}`}>
                Bloqueado <span className="break-all">{b.url}</span>: {b.reason}
              </li>
            ))}
            {r.errors.map((e, i) => (
              <li key={`e-${i}`}>{e}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function isRunning(e: CompanyEnrichment | null) {
  return e?.status === "QUEUED" || e?.status === "RUNNING"
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`
}

export function EnrichmentSummary({ enrichment }: { enrichment: CompanyEnrichment }) {
  if (isRunning(enrichment)) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {enrichment.status === "QUEUED"
          ? "En cola…"
          : enrichment.mode === "AGENT"
            ? "Investigando con IA… puede tardar unos minutos"
            : "Investigando la web…"}
      </p>
    )
  }
  if (enrichment.status !== "COMPLETED" || !enrichment.result) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {enrichment.mode === "AGENT" ? "No se pudo investigar con IA" : "No se pudo investigar la web"}:{" "}
        {enrichment.error ?? "error desconocido"}
      </p>
    )
  }
  const r = enrichment.result
  if (isAgentResult(r)) return <AgentSummary r={r} />
  const nothing =
    r.fieldsUpdated.length + r.contactsAdded.length + r.hiringSignalsAdded.length === 0
  return (
    <div role="status" className="space-y-1 rounded-lg border border-border p-2.5 text-sm">
      <p>{plural(r.pagesVisited.length, "página visitada", "páginas visitadas")}.</p>
      {nothing && <p className="text-muted-foreground">No se encontró nada nuevo.</p>}
      {r.fieldsUpdated.length > 0 && (
        <p>Campos añadidos: {r.fieldsUpdated.map((f) => fieldLabel[f] ?? f).join(", ")}</p>
      )}
      {r.contactsAdded.length > 0 && (
        <p>Contactos: {r.contactsAdded.map((c) => c.value).join(", ")}</p>
      )}
      {r.hiringSignalsAdded.length > 0 && (
        <p>{plural(r.hiringSignalsAdded.length, "señal de contratación", "señales de contratación")} (página de empleo)</p>
      )}
      {r.blockedByRobots.length > 0 && (
        <p className="text-muted-foreground">
          Bloqueadas por robots.txt: {r.blockedByRobots.join(", ")}
        </p>
      )}
      {r.errors.length > 0 && (
        <p className="text-muted-foreground">Avisos: {r.errors.join("; ")}</p>
      )}
    </div>
  )
}

// Lanza la investigación de la web pública (RULE-008) y sigue su estado
// hasta que el worker termina; entonces refresca la tabla/mapa.
export function EnrichCompanyButton({
  company,
}: {
  company: { id: string; website: string | null; domain: string | null }
}) {
  const router = useRouter()
  const [enrichment, setEnrichment] = useState<CompanyEnrichment | null>(null)
  const [pollFailures, setPollFailures] = useState(0)
  const [isPending, startTransition] = useTransition()
  const hasWebsite = Boolean(company.website || company.domain)
  const running = isRunning(enrichment)
  const enrichmentId = enrichment?.id

  // Al abrir el detalle se muestra el último enriquecimiento; si sigue en
  // cola o en curso, el efecto de polling de abajo lo retoma.
  useEffect(() => {
    let cancelled = false
    getLatestCompanyEnrichment(company.id)
      .then((result) => {
        if (cancelled || !result.data) return
        setEnrichment((current) => current ?? result.data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [company.id])

  useEffect(() => {
    if (!enrichmentId || !running || pollFailures >= MAX_POLL_FAILURES) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const result = await getCompanyEnrichment(enrichmentId).catch(() => null)
      if (cancelled) return
      if (!result?.data) {
        setPollFailures((n) => n + 1)
        return
      }
      setPollFailures(0)
      setEnrichment(result.data)
      if (!isRunning(result.data)) router.refresh()
    }, pollDelay(pollFailures))
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [enrichmentId, running, enrichment, pollFailures, router])

  function launch(mode: CompanyEnrichmentMode) {
    startTransition(async () => {
      const result = await enrichCompany(company.id, mode)
      if (result.error) toast.error(result.error)
      else {
        setPollFailures(0)
        setEnrichment(result.data)
      }
    })
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={isPending || running}
          title="Un agente investiga la web, buscadores y LinkedIn de la empresa"
          onClick={() => launch("AGENT")}
        >
          {isPending || running ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          Investigar con IA
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasWebsite || isPending || running}
          title={hasWebsite ? "Visita la web pública respetando robots.txt" : "La empresa no tiene web"}
          onClick={() => launch("SCRAPER")}
        >
          <Globe aria-hidden />
          Investigar web
        </Button>
      </div>
      {enrichment && <EnrichmentSummary enrichment={enrichment} />}
      {running && pollFailures >= MAX_POLL_FAILURES && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo consultar el progreso.{" "}
          <button type="button" className="underline" onClick={() => setPollFailures(0)}>
            Reintentar
          </button>
        </p>
      )}
    </div>
  )
}
