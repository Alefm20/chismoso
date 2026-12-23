import { Suspense } from "react"
import { connection } from "next/server"
import { api, unwrap } from "@/lib/api/client"
import type { Summary } from "@/lib/api/summary-types"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { AttentionPanel, RecentActivity } from "@/components/app/summary/summary-sections"

// Datos del Resumen en una sola petición ligera (GET /summary).
async function SummaryData() {
  // Datos de cada petición: nunca se prerenderizan.
  await connection()
  let summary: Summary
  try {
    summary = unwrap<Summary>(await api.GET("/summary"))
  } catch (err) {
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
      <RecentActivity activity={summary.activity} />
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
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Resumen</h1>
        <p className="text-sm text-muted-foreground">Qué necesita tu atención y qué ha pasado últimamente.</p>
      </div>

      <Suspense fallback={<SummarySkeleton />}>
        <SummaryData />
      </Suspense>
    </RevealGroup>
  )
}
