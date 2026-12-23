import { PageGuard } from "@/components/app/access/page-guard"
import { StudyScreen } from "@/components/app/study/study-screen"

export default function MarketPage() {
  return (
    <PageGuard permission="estudio.ver">
      <StudyScreen />
    </PageGuard>
  )
}
