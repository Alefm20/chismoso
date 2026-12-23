"use client"
// Cómo va la lectura de las webs, en el Resumen. Pide los canales por su cuenta: si el resto del
// Resumen falla, esto sigue, y al revés. Sin `canales.ver` no pinta nada.
import Link from "next/link"
import { RadarIcon } from "lucide-react"
import { nextRunText } from "@/components/app/collection/channels-screen"
import { ChannelHealth, isReadable } from "@/components/app/collection/collection-labels"
import { Can } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { CollectionChannel } from "@/lib/api/collection-types"
import type { SummaryChannel } from "@/lib/api/summary-types"
import { listCollectionChannels } from "@/server-actions/collection"
import { LINK, MoreLink } from "./summary-sections"

const MAX_ROWS = 5

/** Qué hay que mirar y cuándo toca la próxima lectura. Los pausados no cuentan como fallo. */
export function collectionState(channels: readonly CollectionChannel[]) {
  const read = channels.filter((c) => isReadable(c) && c.status !== "ARCHIVADO")
  const active = read.filter((c) => c.status !== "PAUSADO")
  const broken = active.filter((c) => c.health === "ROTO")
  const degraded = active.filter((c) => c.health === "DEGRADADO")
  const next = active.filter((c) => c.nextRunAt).sort((a, b) => a.nextRunAt!.localeCompare(b.nextRunAt!))[0] ?? null
  const parts = [
    [broken.length, "no se puede leer", "no se pueden leer", "health=ROTO&state=active"],
    [degraded.length, "se lee con fallos", "se leen con fallos", "health=DEGRADADO&state=active"],
    [active.filter((c) => c.health === "OK").length, "se lee bien", "se leen bien", "health=OK&state=active"],
    [active.filter((c) => !c.health).length, "sin comprobar todavía", "sin comprobar todavía", "health=NONE&state=active"],
    [read.length - active.length, "en pausa", "en pausa", "state=paused"],
  ] as const
  return { total: read.length, problems: [...broken, ...degraded], next, counts: parts.filter(([n]) => n > 0).map(([n, one, many, query]) => ({ text: n === 1 ? `1 web ${one}` : `${n} webs ${many}`, href: `/collection?${query}` })) }
}

function Block({ reasons }: { reasons: ReadonlyMap<string, string> }) {
  const query = useApiQuery(async () => unwrapAction(await listCollectionChannels()))
  if (query.error) return <ErrorState title="No se pudo cargar la recogida" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} />
  if (!query.data) return <LoadingState rows={2} label="Cargando el estado de la recogida" />
  const { total, problems, next, counts } = collectionState(query.data)
  if (total === 0) return <EmptyState icon={<RadarIcon />} title="Todavía no se lee ninguna web" description="Los precios que hay son los que se anotan a mano o se importan." />
  return (
    <>
      <div className="space-y-1 text-sm">
        <ul aria-label="Cómo se leen" className="flex flex-wrap gap-x-4 gap-y-1 font-medium">
          {counts.map((c) => (
            <li key={c.href}>
              <Link href={c.href} className="underline underline-offset-4">
                {c.text}
              </Link>
            </li>
          ))}
        </ul>
        {next && (
          <p className="text-muted-foreground">
            Próxima lectura:{" "}
            <Link href={`/collection/${next.id}`} className="underline underline-offset-4">
              {next.name}
            </Link>
            , {nextRunText(next)}
          </p>
        )}
      </div>
      {problems.length > 0 && (
        <ul aria-label="Webs con problemas" className="divide-y divide-border">
          {problems.slice(0, MAX_ROWS).map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <Link href={`/collection/${c.id}`} className={`text-sm font-medium break-words ${LINK}`}>
                  {c.name}
                </Link>
                {reasons.has(c.id) && <p className="text-xs text-muted-foreground">{reasons.get(c.id)}</p>}
              </div>
              <ChannelHealth health={c.health} />
            </li>
          ))}
        </ul>
      )}
      <MoreLink href="/collection">Ver todas las webs</MoreLink>
    </>
  )
}

/** `problems`: los canales con fallos del resumen, que traen el motivo; sin ellos se ve lo demás. */
export function CollectionStatus({ problems }: { problems?: readonly SummaryChannel[] }) {
  const reasons = new Map((problems ?? []).flatMap((c) => (c.lastRun?.reason ? [[c.id, c.lastRun.reason] as const] : [])))
  return (
    <Can permission="canales.ver">
      <InfoCard title="Recogida de precios" description="Las webs que se leen solas cada día. Las horas son de Cuba.">
        <Block reasons={reasons} />
      </InfoCard>
    </Can>
  )
}
