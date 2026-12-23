"use client"
// Bloque para la ficha de una competencia (S6-C): sus webs que se leen solas, cómo están y cuándo
// toca la próxima. Pide los canales por su cuenta; sin `canales.ver` no pinta nada.
import Link from "next/link"
import { RadarIcon } from "lucide-react"
import { Can } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import { listCollectionChannels } from "@/server-actions/collection"
import { nextRunText } from "./channels-screen"
import { ChannelHealth, healthHint, isReadable } from "./collection-labels"

function Block({ competitorId }: { competitorId: string }) {
  const channels = useApiQuery(async () => unwrapAction(await listCollectionChannels()), [competitorId])
  const own = channels.data?.filter((c) => c.competitorId === competitorId && isReadable(c))
  return (
    <InfoCard title="Lectura de su web" description="De dónde salen sus precios sin que nadie los escriba.">
      {channels.error ? (
        <ErrorState description={channels.error} onRetry={() => void channels.reload()} retrying={channels.loading} />
      ) : !own ? (
        <LoadingState rows={2} label="Cargando la lectura de su web" />
      ) : own.length === 0 ? (
        <EmptyState icon={<RadarIcon />} title="Todavía no se lee sola" description="Sus ofertas son las que se anotan a mano." />
      ) : (
        <ul aria-label="Webs que se leen" className="flex flex-col divide-y text-sm">
          {own.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 py-2">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/collection/${c.id}`} className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
                  {c.name}
                </Link>
                <ChannelHealth health={c.health} />
              </span>
              <span className="text-muted-foreground">{healthHint(c.health)}</span>
              <span className="text-xs text-muted-foreground">Próxima lectura: {nextRunText(c)}</span>
            </li>
          ))}
        </ul>
      )}
    </InfoCard>
  )
}

export function CompetitorHealth({ competitorId }: { competitorId: string }) {
  return (
    <Can permission="canales.ver">
      <Block competitorId={competitorId} />
    </Can>
  )
}
