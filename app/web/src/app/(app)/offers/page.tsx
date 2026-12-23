import { PageGuard } from "@/components/app/access/page-guard"
import { OffersScreen } from "@/components/app/market/offers-screen"

export default function OffersPage() {
  return (
    <PageGuard permission="ofertas.ver">
      <OffersScreen />
    </PageGuard>
  )
}
