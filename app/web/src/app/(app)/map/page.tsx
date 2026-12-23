import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type { CompanyMapResult } from "@/lib/api/company-types"
import { Skeleton } from "@/components/ui/skeleton"
import { MapWorkspace } from "@/components/app/map/map-workspace"
import { parseMapSearchParams, parseMapUi, toMapApiQuery } from "@/components/app/map/query"

type SearchParams = Promise<Record<string, string | string[] | undefined>>

async function MapData({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams
  const search = parseMapSearchParams(raw)
  const ui = parseMapUi(raw)

  let data: CompanyMapResult
  try {
    // Todo el conjunto filtrado en una respuesta ligera (hasta el tope de la API).
    data = unwrap<CompanyMapResult>(
      await api.GET("/company-targets/map", { params: { query: toMapApiQuery(search) } }),
    )
  } catch (err) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div
          role="alert"
          className="max-w-md rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
        >
          No se pudieron cargar las empresas
          {err instanceof Error && err.message ? `: ${err.message}` : "."} Recarga la página para
          reintentar.
        </div>
      </div>
    )
  }

  return <MapWorkspace data={data} search={search} ui={ui} />
}

export default function MapPage({ searchParams }: { searchParams: SearchParams }) {
  // Ocupa todo el alto bajo la cabecera (3.5rem) anulando el padding del layout.
  return (
    <div className="-m-6 h-[calc(100vh-3.5rem)]">
      <h1 className="sr-only">Mapa de empresas</h1>
      <Suspense fallback={<Skeleton className="h-full w-full rounded-none" />}>
        <MapData searchParams={searchParams} />
      </Suspense>
    </div>
  )
}
