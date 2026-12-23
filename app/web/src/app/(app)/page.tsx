import { Suspense } from "react"
import { unstable_rethrow } from "next/navigation"
import { ApiError, getApi, unwrap } from "@/lib/api/client"
import { getMe } from "@/lib/session/server"
import type { Summary } from "@/lib/api/summary-types"
import { EmptyState } from "@/components/ui/empty-state"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { CollectionStatus } from "@/components/app/summary/collection-status"
import { AttentionPanel, PriceChanges, RecentActivity } from "@/components/app/summary/summary-sections"
import { PageGuard } from "@/components/app/access/page-guard"
import { RefreshError } from "@/components/app/access/refresh-error"
import { errorMessage } from "@/lib/api/api-errors"

// Una sola petición ligera (GET /summary) para lo pendiente y lo que cambió. La recogida pide lo
// suyo: si una de las dos falla, la otra se ve igual.
async function SummaryData() {
  let summary: Summary
  let myId: string
  try {
    summary = unwrap<Summary>(await (await getApi()).GET("/summary"))
    myId = (await getMe()).user.id
  } catch (err) {
    unstable_rethrow(err)
    return (
      <div className="space-y-6">
        {err instanceof ApiError && err.status === 403 ? (
          <EmptyState title="Tu resumen aún está vacío" description="Con tu rol todavía no hay datos que mostrar aquí. Usa el menú para abrir tus pantallas." />
        ) : (
          <RefreshError title="No se pudo cargar lo pendiente ni lo que cambió" description={errorMessage(err)} />
        )}
        <CollectionStatus />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <AttentionPanel attention={summary.attention} />
      <PriceChanges changes={summary.priceChanges} period={summary.period} />
      <RecentActivity activity={summary.activity} myId={myId} now={summary.generatedAt} />
      <CollectionStatus problems={summary.channels?.items} />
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
          <p className="text-sm text-muted-foreground">Qué espera tu decisión, qué ha cambiado y cómo va la recogida de precios.</p>
        </div>

        <Suspense fallback={<SummarySkeleton />}>
          <SummaryData />
        </Suspense>
      </RevealGroup>
    </PageGuard>
  )
}
