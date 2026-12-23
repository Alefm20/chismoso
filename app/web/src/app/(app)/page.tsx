import { Suspense } from "react"
import { unstable_rethrow } from "next/navigation"
import { ApiError, getApi, unwrap } from "@/lib/api/client"
import { getMe } from "@/lib/session/server"
import type { Summary } from "@/lib/api/summary-types"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { AttentionPanel, RecentActivity } from "@/components/app/summary/summary-sections"
import { PageGuard } from "@/components/app/access/page-guard"

// Datos del Resumen en una sola petición ligera (GET /summary).
async function SummaryData() {
  let summary: Summary
  let myId: string
  try {
    summary = unwrap<Summary>(await (await getApi()).GET("/summary"))
    myId = (await getMe()).user.id
  } catch (err) {
    unstable_rethrow(err)
    if (err instanceof ApiError && err.status === 403) {
      return <EmptyState title="Tu resumen aún está vacío" description="Con tu rol todavía no hay datos que mostrar aquí. Usa el menú para abrir tus pantallas." />
    }
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
        No se pudo cargar el resumen
        {err instanceof Error && err.message ? `: ${err.message}` : "."}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <AttentionPanel attention={summary.attention} />
      <RecentActivity activity={summary.activity} myId={myId} />
    </div>
  )
}

function SummarySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  )
}

export default function ResumenPage() {
  return (
    <PageGuard permission={null}>
      <RevealGroup className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Resumen</h1>
          <p className="text-sm text-muted-foreground">Qué necesita tu atención y qué ha pasado últimamente.</p>
        </div>

        <Suspense fallback={<SummarySkeleton />}>
          <SummaryData />
        </Suspense>
      </RevealGroup>
    </PageGuard>
  )
}
