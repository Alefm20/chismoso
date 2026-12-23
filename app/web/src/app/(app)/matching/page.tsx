import { PageGuard } from "@/components/app/access/page-guard"
import { MatchQueueScreen } from "@/components/app/matching/match-queue-screen"

/** `/matching?offer=…` abre una sola oferta: para emparejarla o cambiar su producto. */
export default function MatchingPage({ searchParams }: PageProps<"/matching">) {
  return (
    <PageGuard permission="ofertas.editar">
      <Matching searchParams={searchParams} />
    </PageGuard>
  )
}

async function Matching({ searchParams }: Pick<PageProps<"/matching">, "searchParams">) {
  const { offer } = await searchParams
  const offerId = typeof offer === "string" ? offer : undefined
  return <MatchQueueScreen key={offerId} offerId={offerId} />
}
