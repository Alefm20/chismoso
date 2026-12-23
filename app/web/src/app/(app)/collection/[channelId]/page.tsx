import { PageGuard } from "@/components/app/access/page-guard"
import { ChannelDetail } from "@/components/app/collection/channel-detail"

export default function ChannelPage() {
  return (
    <PageGuard permission="canales.ver">
      <ChannelDetail />
    </PageGuard>
  )
}
