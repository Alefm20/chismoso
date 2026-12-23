import { Suspense } from "react"
import Link from "next/link"
import { Building2, MapPin, Search } from "lucide-react"
import { api, unwrap } from "@/lib/api/client"
import type { Summary } from "@/lib/api/summary-types"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { RevealGroup } from "@/components/ui/reveal"
import { cn } from "cn"
import {
  AttentionPanel,
  KpiCards,
  RecentActivity,
  SetupGuide,
} from "@/components/app/summary/summary-sections"
import { needsSetup } from "@/components/app/summary/summary-format"

type SearchParams = Promise<Record<string, string | string[] | undefined>>

const PERIODS = [7, 30] as const

function parsePeriod(raw: string | string[] | undefined): 7 | 30 {
  return (Array.isArray(raw) ? raw[0] : raw) === "30" ? 30 : 7
}

// Datos del Resumen en una sola petición ligera (GET /summary).
async function SummaryData({ searchParams }: { searchParams: SearchParams }) {
  const period = parsePeriod((await searchParams).period)
  let summary: Summary
  try {
    summary = unwrap<Summary>(
      await api.GET("/summary", { params: { query: { period: String(period) } } }),
    )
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
      <nav aria-label="Periodo" className="inline-flex rounded-lg border border-border p-0.5">
        {PERIODS.map((p) => (
          <Link
            key={p}
            href={p === 7 ? "/" : `/?period=${p}`}
            aria-current={summary.period === p ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1 text-sm transition-colors",
              summary.period === p
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {p} días
          </Link>
        ))}
      </nav>

      {needsSetup(summary.setup) && <SetupGuide setup={summary.setup} />}

      <AttentionPanel attention={summary.attention} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCards kpis={summary.kpis} period={summary.period} />
      </div>

      <RecentActivity activity={summary.activity} />
    </div>
  )
}

function SummarySkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-20 w-full" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 w-full" />
        ))}
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  )
}

export default function ResumenPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <RevealGroup className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Resumen</h1>
          <p className="text-sm text-muted-foreground">
            Qué necesita tu atención, cómo va tu búsqueda y qué ha pasado últimamente.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" nativeButton={false} render={<Link href="/search" />}>
            <Search /> Nueva búsqueda
          </Button>
          <Button variant="outline" nativeButton={false} render={<Link href="/companies" />}>
            <Building2 /> Añadir empresa
          </Button>
          <Button variant="outline" nativeButton={false} render={<Link href="/map" />}>
            <MapPin /> Abrir mapa
          </Button>
        </div>
      </div>

      <Suspense fallback={<SummarySkeleton />}>
        <SummaryData searchParams={searchParams} />
      </Suspense>
    </RevealGroup>
  )
}
