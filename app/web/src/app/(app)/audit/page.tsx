import { PageGuard } from "@/components/app/access/page-guard"
import { AuditScreen } from "@/components/app/access/audit-screen"

export default function AuditPage() {
  return (
    <PageGuard permission="auditoria.ver">
      <AuditScreen />
    </PageGuard>
  )
}
