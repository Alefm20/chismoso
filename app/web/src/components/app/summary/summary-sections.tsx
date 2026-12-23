"use client"

import Link from "next/link"
import { ArrowRight, CheckCircle2, TagIcon } from "lucide-react"
import { cn } from "cn"
import { CUBA } from "@/components/app/market/market-utils"
import { canOpen } from "@/components/app/nav/nav.config"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { Badge } from "@/components/ui/badge"
import { EmptyState } from "@/components/ui/empty-state"
import type { Summary, SummaryPriceChange } from "@/lib/api/summary-types"
import { formatZonedDateTime } from "@/lib/date"
import { formatPrice } from "@/lib/format"
import { formatDay } from "@/lib/fx/rates"
import { actorLabel, changeText, describeActivity, relativeTime, splitAttention, type AttentionEntry } from "./summary-format"

const SEVERITY_STYLE = {
  error: "border-destructive/40 bg-destructive/5",
  warning: "border-amber-500/40 bg-amber-500/5",
  info: "border-border bg-muted/40",
} as const

export const LINK = "underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
const MORE = `inline-flex w-fit items-center gap-1 text-sm font-medium ${LINK}`

/** Enlace al pie de un bloque, hacia la lista completa. */
export function MoreLink({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className={MORE}>
      {children} <ArrowRight className="size-3.5" aria-hidden />
    </Link>
  )
}

function Entries({ id, title, entries }: { id: string; title: string; entries: AttentionEntry[] }) {
  const box = "flex items-center justify-between gap-3 rounded-lg border p-3 text-sm"
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="text-sm font-medium text-muted-foreground">
        {title}
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((e) => (
          <li key={e.key}>
            {e.href ? (
              <Link href={e.href} className={cn("group transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring", box, SEVERITY_STYLE[e.severity])}>
                <span className="font-medium">{e.text}</span>
                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
                  {e.cta} <ArrowRight className="size-3.5" aria-hidden />
                </span>
              </Link>
            ) : (
              <div className={cn(box, SEVERITY_STYLE[e.severity])}>{e.text}</div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Primero lo que esta persona puede decidir; después, lo que le conviene saber. */
export function AttentionPanel({ attention }: { attention: Summary["attention"] }) {
  const { can } = usePermissions()
  const { decide, know } = splitAttention(attention, can)
  return (
    <div className="space-y-6">
      {decide.length > 0 ? (
        <Entries id="decide-title" title="Espera tu decisión" entries={decide} />
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden />
          Nada espera tu decisión.
        </div>
      )}
      {know.length > 0 && <Entries id="know-title" title="Conviene que lo sepas" entries={know} />}
    </div>
  )
}

function PriceChangeRow({ change: c }: { change: SummaryPriceChange }) {
  const { can } = usePermissions()
  const pct = changeText(c.changePct)
  const product = c.product && `/products/${c.product.id}`
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <Link href={`/offers?offer=${c.offerId}`} className={cn("text-sm font-medium break-words", LINK)}>
          {c.offerTitle}
        </Link>
        <p className="text-xs break-words text-muted-foreground">
          {c.competitor?.name ?? "Vendedor sin registrar"}
          {c.product && (
            <>
              {" · Compite con "}
              {product && canOpen(product, can) ? (
                <Link href={product} className="underline underline-offset-4">
                  {c.product.name}
                </Link>
              ) : (
                c.product.name
              )}
            </>
          )}
        </p>
      </div>
      <div className="text-right text-sm tabular-nums">
        <p>
          <span className="sr-only">Antes </span>
          <span className="text-muted-foreground">{formatPrice(c.before)}</span>
          <span aria-hidden> → </span>
          <span className="sr-only">, ahora </span>
          <span className="font-medium">{formatPrice(c.after)}</span>
        </p>
        <p className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
          {pct && <Badge variant="outline">{pct}</Badge>}
          <time dateTime={c.date}>{formatDay(c.date)}</time>
        </p>
      </div>
    </li>
  )
}

/** Precios que cambió la competencia. Sin permiso para ver ofertas (null) no se pinta. */
export function PriceChanges({ changes, period }: { changes: Summary["priceChanges"]; period: number }) {
  if (!changes) return null
  const { total, items } = changes
  return (
    <InfoCard title="Precios que cambiaron en la competencia" description={`En los últimos ${period} días. Primero, los que compiten con productos tuyos.`}>
      {items.length === 0 ? (
        <EmptyState icon={<TagIcon />} title="Ningún precio ha cambiado" description="Aquí saldrán los cambios que se encuentren al leer las webs o al anotar un precio." />
      ) : (
        <>
          <ul aria-label="Cambios de precio" className="divide-y divide-border">
            {items.map((c, i) => (
              // Una oferta puede cambiar varias veces, incluso el mismo día.
              <PriceChangeRow key={`${c.offerId}:${i}`} change={c} />
            ))}
          </ul>
          <MoreLink href={`/offers?changed=${period}`}>{total === 1 ? "Ver la oferta que cambió" : `${total} cambios: ver las ofertas que cambiaron`}</MoreLink>
        </>
      )}
    </InfoCard>
  )
}

/** A qué pantalla lleva cada cosa de la actividad; sin pantalla propia, null. */
function activityHref({ entityType, entityId }: Summary["activity"][number]): string | null {
  if (entityType === "AgentRun") return `/agent?tab=runs&run=${entityId}`
  return { AgentPlan: "/agent?tab=planes", AgentGoal: "/agent?tab=goals", ActionProposal: "/agent?tab=approvals", SystemSettings: "/settings" }[entityType] ?? null
}

export function RecentActivity({ activity, myId, now }: { activity: Summary["activity"]; myId: string; /** Cuándo se hizo el resumen. */ now: string }) {
  const { can } = usePermissions()
  return (
    <InfoCard title="Actividad reciente">
      {activity.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay actividad. Aquí verás lo que hagan las personas, el asistente y el sistema.</p>
      ) : (
        <ul className="divide-y divide-border">
          {activity.map((row) => {
            const text = describeActivity(row)
            const href = activityHref(row)
            return (
              <li key={row.id} className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {href && canOpen(href, can) ? (
                      <Link href={href} className={LINK}>
                        {text}
                      </Link>
                    ) : (
                      text
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">{actorLabel(row, myId)}</p>
                </div>
                <time dateTime={row.occurredAt} title={formatZonedDateTime(row.occurredAt, CUBA)} className="shrink-0 text-xs text-muted-foreground">
                  {relativeTime(row.occurredAt, new Date(now))}
                </time>
              </li>
            )
          })}
        </ul>
      )}
    </InfoCard>
  )
}
