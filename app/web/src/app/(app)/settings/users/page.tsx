import { PageGuard } from "@/components/app/access/page-guard"
import { UsersScreen } from "@/components/app/access/users-screen"

export default function UsersPage() {
  return (
    <PageGuard permission="usuarios.ver">
      <UsersScreen />
    </PageGuard>
  )
}
