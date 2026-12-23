import { PageGuard } from "@/components/app/access/page-guard"
import { CompetitorsScreen } from "@/components/app/market/competitors-screen"

export default function CompetitorsPage() {
  return (
    <PageGuard permission="competidores.ver">
      <CompetitorsScreen />
    </PageGuard>
  )
}
