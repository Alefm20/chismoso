"use client"
// Quién oferta más: qué parte de los anuncios es de cada competencia.
import Link from "next/link"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { useApiQuery } from "@/hooks/use-api-query"
import { unwrapAction } from "@/lib/api/api-errors"
import type { Share } from "@/lib/api/study-types"
import { getStudyShare } from "@/server-actions/study"
import { plural } from "@/components/app/market/market-utils"
import { NotEnough, OfferBars, OfferedNote, StudyQuery, type OfferBar } from "./study-parts"
import { sellersText, shareRest, tooFewText, type StudyFilter } from "./study-utils"

const LIMIT = 15

function shareBars(data: Share, link: boolean): OfferBar[] {
  const rest = shareRest(data)
  return [
    ...data.items.map((c) => ({
      id: c.competitorId,
      name: link ? (
        <Link href={`/competitors/${c.competitorId}`} className="underline underline-offset-4">
          {c.name}
        </Link>
      ) : (
        c.name
      ),
      offers: c.offers,
      pct: c.pct,
      detail: plural(c.products, "producto", "productos"),
    })),
    ...(rest.offers > 0 ? [{ id: "rest", name: plural(rest.competitors, "competencia más", "competencias más"), offers: rest.offers, pct: rest.pct, muted: true }] : []),
    ...(data.unidentified.offers > 0 ? [{ id: "unidentified", name: "Sin competencia asignada", offers: data.unidentified.offers, pct: data.unidentified.pct, detail: `De ${sellersText(data.unidentified.sellers)}`, muted: true }] : []),
  ]
}

export function SharePanel({ filter }: { filter: StudyFilter }) {
  const { can } = usePermissions()
  const query = useApiQuery(async () => unwrapAction(await getStudyShare({ ...filter, limit: LIMIT })), [filter.market, filter.category])
  return (
    <StudyQuery query={query} label="el reparto">
      {(data) => (
        <InfoCard title="Quién oferta más" description="Qué parte de los anuncios es de cada competencia. No dice quién tiene más clientes.">
          {data.offers < data.minOffers ? <NotEnough>{tooFewText(data.offers, data.minOffers)}.</NotEnough> : <OfferBars label="Competencias por número de ofertas" bars={shareBars(data, can("competidores.ver"))} />}
          <OfferedNote offers={data.offers} day={data.day}>
            De {sellersText(data.sellers)}.
          </OfferedNote>
        </InfoCard>
      )}
    </StudyQuery>
  )
}
