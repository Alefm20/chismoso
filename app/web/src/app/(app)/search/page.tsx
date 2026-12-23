import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type { JobSource, SearchDefinition } from "@/lib/api/search-types"
import { Skeleton } from "@/components/ui/skeleton"
import { SourcesTable } from "@/components/app/search/sources-table"
import { NewSearchDialog, RecentSearches } from "@/components/app/search/recent-searches"
import { RevealGroup } from "@/components/ui/reveal"

async function SearchCenterData() {
  const [sources, definitions] = await Promise.all([
    unwrap<JobSource[]>(await api.GET("/sources")),
    unwrap<SearchDefinition[]>(await api.GET("/search-definitions")),
  ])

  return (
    <div className="space-y-8">
      <section className="space-y-3" aria-labelledby="recent-searches">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="recent-searches" className="text-lg font-semibold">
            Búsquedas recientes
          </h2>
          <NewSearchDialog sources={sources} />
        </div>
        <RecentSearches definitions={definitions} sources={sources} />
      </section>

      <section className="space-y-3" aria-labelledby="sources">
        <div>
          <h2 id="sources" className="text-lg font-semibold">
            Fuentes
          </h2>
          <p className="text-sm text-muted-foreground">
            Dónde puede buscar el sistema y quién puede lanzar cada fuente. Una fuente desactivada
            no se usa en ninguna búsqueda, ni manual, ni del agente, ni programada.
          </p>
        </div>
        <SourcesTable sources={sources} />
      </section>
    </div>
  )
}

export default function SearchCenterPage() {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Centro de búsqueda</h1>
        <p className="text-sm text-muted-foreground">
          Todas las búsquedas pasan por aquí: las lances tú, el agente o la programación.
        </p>
      </div>

      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <SearchCenterData />
      </Suspense>
    </RevealGroup>
  )
}
