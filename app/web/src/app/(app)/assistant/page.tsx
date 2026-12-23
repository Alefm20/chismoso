import { FullPage } from "@/components/assistant/shells/full-page"
import { PageGuard } from "@/components/app/access/page-guard"

export default function AssistantPage() {
  return (
    <PageGuard permission="ia.usar">
      <FullPage />
    </PageGuard>
  )
}
