import { PageGuard } from "@/components/app/access/page-guard"
import { StoreScreen } from "@/components/app/store/store-connection"

export default function TioDominPage() {
  return (
    <PageGuard permission="tienda.ver">
      <StoreScreen />
    </PageGuard>
  )
}
