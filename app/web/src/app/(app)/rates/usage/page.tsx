import { PageGuard } from "@/components/app/access/page-guard"
import { RateUsageScreen } from "@/components/app/rates/rate-usage-screen"

export default function RateUsagePage() {
  return (
    <PageGuard permission="tasas.ver">
      <RateUsageScreen />
    </PageGuard>
  )
}
