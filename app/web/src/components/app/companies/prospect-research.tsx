import { Info } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import type {
  CompanyTargetListItem,
  ContactChannel,
  Evidence,
  ProspectConfidence,
  ProspectCriterionRationale,
  ProspectNeedKind,
  ProspectScoreBreakdown,
} from "@/lib/api/company-types"

const CRITERIA: { key: keyof ProspectScoreBreakdown; label: string; max: number }[] = [
  { key: "services", label: "Servicios", max: 25 },
  { key: "need", label: "Necesidad", max: 25 },
  { key: "economic", label: "Capacidad económica", max: 15 },
  { key: "contact", label: "Contacto", max: 10 },
  { key: "external", label: "Señales externas", max: 15 },
  { key: "location", label: "Ubicación", max: 10 },
]

const needKindLabel: Record<ProspectNeedKind, string> = {
  DEMONSTRATED: "Demostrada",
  INFERRED: "Inferida",
}

const confidenceLabel: Record<ProspectConfidence, string> = {
  LOW: "Confianza baja",
  MEDIUM: "Confianza media",
  HIGH: "Confianza alta",
}

// Solo http(s) llega a un href (nada de javascript:/data:).
export function isHttpUrl(url: string | null | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url))
}

const linkClass = "text-primary underline-offset-4 hover:underline break-all"

// Evidencia repetida (misma url y extracto) se muestra una vez.
function dedupeEvidence(evidence: Evidence[]) {
  const seen = new Set<string>()
  return evidence.filter((e) => {
    const key = `${e.url.trim()}\n${e.excerpt.trim()}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function CriterionWhy({ label, rationale }: { label: string; rationale: ProspectCriterionRationale }) {
  const urls = rationale.evidenceUrls.filter(isHttpUrl)
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`Por qué: ${label}`}
        className="inline-flex size-4 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Info className="size-3.5" aria-hidden />
      </PopoverTrigger>
      <PopoverContent side="top">
        <PopoverTitle>{label}</PopoverTitle>
        <p>{rationale.reason}</p>
        {rationale.serverReason && (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Calculado por FindWork:</span> {rationale.serverReason}
          </p>
        )}
        {urls.length > 0 && (
          <ul className="space-y-0.5 text-xs">
            {urls.map((url) => (
              <li key={url}>
                <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {url}
                </a>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

// Investigación de prospecto (S3): puntuación por criterios, necesidad,
// servicio, encaje, zona y evidencia (la evidencia solo viene en el
// detalle, GET /company-targets/:id). Nada si el target no se investigó.
export function ProspectResearch({
  target,
  evidence: rawEvidence = [],
}: {
  target: CompanyTargetListItem
  evidence?: Evidence[]
}) {
  const { company } = target
  const evidence = dedupeEvidence(rawEvidence)
  const zone = [company.district, company.metroArea].filter(Boolean).join(" · ")
  const researched = Boolean(target.scoreBreakdown || target.researchedAt || evidence.length)
  if (!researched) return null

  return (
    <section className="space-y-3" aria-label="Investigación del prospecto">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">Investigación</h3>
        {target.classification && <Badge>{target.classification}</Badge>}
        {target.score !== null && target.scoreBreakdown && (
          <span className="text-sm tabular-nums">{`${Math.round(target.score)}/100`}</span>
        )}
        {target.confidence && (
          <span className="text-xs text-muted-foreground">{confidenceLabel[target.confidence]}</span>
        )}
      </div>

      {target.scoreBreakdown && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
          {CRITERIA.map((c) => (
            <div key={c.key} className="flex justify-between text-sm">
              <dt className="flex items-center gap-1 text-muted-foreground">
                {c.label}
                {target.scoreRationale?.[c.key] && (
                  <CriterionWhy label={c.label} rationale={target.scoreRationale[c.key]!} />
                )}
              </dt>
              <dd className="tabular-nums">{`${target.scoreBreakdown![c.key]}/${c.max}`}</dd>
            </div>
          ))}
        </dl>
      )}

      <dl className="space-y-2">
        {target.need && (
          <div>
            <dt className="flex items-center gap-2 text-xs text-muted-foreground">
              Necesidad
              {target.needKind && (
                <Badge variant={target.needKind === "DEMONSTRATED" ? "secondary" : "outline"}>
                  {needKindLabel[target.needKind]}
                </Badge>
              )}
            </dt>
            <dd className="text-sm">{target.need}</dd>
          </div>
        )}
        {target.offer && (
          <div>
            <dt className="text-xs text-muted-foreground">Servicio a ofrecer</dt>
            <dd className="text-sm">{target.offer}</dd>
          </div>
        )}
        {target.fitRationale && (
          <div>
            <dt className="text-xs text-muted-foreground">Por qué encaja</dt>
            <dd className="text-sm">{target.fitRationale}</dd>
          </div>
        )}
        {zone && (
          <div>
            <dt className="text-xs text-muted-foreground">Alcaldía y zona</dt>
            <dd className="text-sm">{zone}</dd>
          </div>
        )}
      </dl>

      {evidence.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-xs text-muted-foreground">Evidencia ({evidence.length})</h4>
          {evidence.map((e) => (
            <div key={e.id} className="rounded-lg border border-border p-2.5">
              <div className="flex items-center justify-between gap-2">
                {isHttpUrl(e.url) ? (
                  <a href={e.url} target="_blank" rel="noopener noreferrer" className={`text-xs ${linkClass}`}>
                    {e.url}
                  </a>
                ) : (
                  <span className="text-xs break-all text-muted-foreground">{e.url}</span>
                )}
                <Badge variant="outline">{e.type === "FACT" ? "Hecho" : "Inferencia"}</Badge>
              </div>
              <p className="mt-1.5 text-sm text-muted-foreground">{e.excerpt}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

// Contactos de la empresa con la fuente pública donde se leyeron.
export function CompanyContacts({ contacts }: { contacts: ContactChannel[] }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Contactos ({contacts.length})</h3>
      {contacts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Sin canales de contacto.</p>
      ) : (
        contacts.map((contact) => (
          <div
            key={contact.id}
            className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5 text-sm"
          >
            <div className="min-w-0">
              <p className="font-medium">{contact.personName ?? contact.value}</p>
              <p className="text-xs text-muted-foreground">
                {[contact.personName ? contact.value : null, contact.role ?? (contact.personName ? null : contact.type)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {contact.sourceUrl && !isHttpUrl(contact.sourceUrl) && (
                <p className="text-xs break-all text-muted-foreground">{`Fuente: ${contact.sourceUrl}`}</p>
              )}
              {isHttpUrl(contact.sourceUrl) && (
                <a
                  href={contact.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Fuente de ${contact.value}`}
                  className={`text-xs ${linkClass}`}
                >
                  Fuente
                </a>
              )}
            </div>
            <Badge variant="outline">{contact.type}</Badge>
          </div>
        ))
      )}
    </section>
  )
}
