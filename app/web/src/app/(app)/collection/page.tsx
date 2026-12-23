import { PageGuard } from "@/components/app/access/page-guard"
import { ChannelsScreen } from "@/components/app/collection/channels-screen"

export default function CollectionPage() {
  return (
    <PageGuard permission="canales.ver">
      <ChannelsScreen />
    </PageGuard>
  )
}
