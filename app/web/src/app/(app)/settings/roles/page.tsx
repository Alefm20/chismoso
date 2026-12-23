import { PageGuard } from "@/components/app/access/page-guard"
import { RolesScreen } from "@/components/app/access/roles-screen"

export default function RolesPage() {
  return (
    <PageGuard permission="roles.ver">
      <RolesScreen />
    </PageGuard>
  )
}
