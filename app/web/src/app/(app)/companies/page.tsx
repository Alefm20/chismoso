import { Suspense } from "react"
import Link from "next/link"
import { redirect } from "next/navigation"
import { MapPin } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mapHrefFromCompanies } from "@/components/app/map/query"
import { api, unwrap } from "@/lib/api/client"
import type { CompanyTargetPage } from "@/lib/api/company-types"
import { Skeleton } from "@/components/ui/skeleton"
import { AddCompanyDialog } from "@/components/app/companies/add-company-dialog"
import { CompanyTargetsTable } from "@/components/app/companies/company-targets-table"
import { CompanyTargetFilters } from "@/components/app/companies/filters"
import { NewSearchDialog } from "@/components/app/companies/new-search-dialog"
import { CompaniesPagination } from "@/components/app/companies/companies-pagination"
import {
  hasActiveFilters,
  parseCompanySearchParams,
  toApiQuery,
  type CompanySearch,
} from "@/components/app/companies/query"
import { Reveal, RevealGroup } from "@/components/ui/reveal"

type SearchParams = Promise<Record<string, string | string[] | undefined>>

async function CompaniesData({ search }: { search: CompanySearch }) {
  let result: CompanyTargetPage
  try {
    // Filtros, orden y paginación en servidor; la respuesta ya incluye
    // contactos y señales de cada empresa (sin N+1).
    result = unwrap<CompanyTargetPage>(
      await api.GET("/company-targets", { params: { query: toApiQuery(search) } }),
    )
  } catch (err) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
      >
        No se pudieron cargar las empresas
        {err instanceof Error && err.message ? `: ${err.message}` : "."}
      </div>
    )
  }

  return (
    // Ajustada al alto (FIT_PATHS): la tabla se lleva el alto libre y la
    // paginación queda siempre visible debajo.
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <CompanyTargetsTable
        fill
        targets={result.items}
        emptyMessage={
          hasActiveFilters(search)
            ? "No hay empresas para los filtros seleccionados."
            : "Todavía no hay empresas. Lanza una búsqueda o añade una manualmente."
        }
      />
      <div className="shrink-0">
        <CompaniesPagination page={result.page} pageSize={result.pageSize} total={result.total} />
      </div>
    </div>
  )
}

async function CompaniesDataResolver({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams
  // El mapa vive ahora en /map: los enlaces antiguos (?view=map) se redirigen
  // conservando los filtros.
  if (raw.view === "map") redirect(mapHrefFromCompanies(raw))
  const search = parseCompanySearchParams(raw)
  return <CompaniesData search={search} />
}

// searchParams es dato de petición: se lee dentro de Suspense para no bloquear
// la ruta. El botón apunta a /map con los filtros activos.
async function MapLinkButton({ searchParams }: { searchParams: SearchParams }) {
  const href = mapHrefFromCompanies(await searchParams)
  return (
    <Button variant="outline" nativeButton={false} render={<Link href={href} />}>
      <MapPin /> Ver en mapa
    </Button>
  )
}

export default function CompaniesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <RevealGroup className="flex shrink-0 flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Empresas</h1>
            <p className="text-sm text-muted-foreground">
              Empresas descubiertas o añadidas a mano, como posibles empleadores o clientes,
              reconciliadas entre vías sin duplicados.
            </p>
          </div>
          <div className="flex gap-2">
            <Suspense
              fallback={
                <Button variant="outline" disabled>
                  <MapPin /> Ver en mapa
                </Button>
              }
            >
              <MapLinkButton searchParams={searchParams} />
            </Suspense>
            <AddCompanyDialog />
            <NewSearchDialog />
          </div>
        </div>

        <Suspense fallback={<Skeleton className="h-20 w-full" />}>
          <CompanyTargetFilters />
        </Suspense>
      </RevealGroup>

      {/* Fuera del RevealGroup: desde un Server Component, RevealGroup no
          reconoce un <Reveal> hijo (referencia de cliente) y lo envuelve en
          otro sin clases, que crece con la tabla y rompe el reparto del alto.
          delay = 3.er bloque de la cascada (stagger 0.06). */}
      <Reveal delay={0.12} className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <CompaniesDataResolver searchParams={searchParams} />
        </Suspense>
      </Reveal>
    </div>
  )
}
