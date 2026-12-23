import { PageGuard } from "@/components/app/access/page-guard"
import { CompetitorDetail } from "@/components/app/market/competitor-detail"

export default function CompetitorPage() {
  return (
    <PageGuard permission="competidores.ver">
      <CompetitorDetail />
    </PageGuard>
  )
}
