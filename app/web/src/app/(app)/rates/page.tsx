import { PageGuard } from "@/components/app/access/page-guard"
import { RatesScreen } from "@/components/app/rates/rates-screen"

export default function RatesPage() {
  return (
    <PageGuard permission="tasas.ver">
      <RatesScreen />
    </PageGuard>
  )
}
