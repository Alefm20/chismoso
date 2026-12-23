import { PageGuard } from "@/components/app/access/page-guard"
import { MatchQueueScreen } from "@/components/app/matching/match-queue-screen"

/** `/matching?offer=…` abre una sola oferta: para emparejarla o cambiar su producto. */
export default async function MatchingPage({ searchParams }: PageProps<"/matching">) {
  const { offer } = await searchParams
  const offerId = typeof offer === "string" ? offer : undefined
  return (
    <PageGuard permission="ofertas.editar">
      <MatchQueueScreen key={offerId} offerId={offerId} />
    </PageGuard>
  )
}
