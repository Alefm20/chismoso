import { PageGuard } from "@/components/app/access/page-guard"
import { MarketImportScreen } from "@/components/app/matching/market-import-screen"

export default function ImportOffersPage() {
  return (
    <PageGuard permission="ofertas.editar">
      <MarketImportScreen />
    </PageGuard>
  )
}
