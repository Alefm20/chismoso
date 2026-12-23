import { Suspense } from "react"
import Link from "next/link"
import { ApiError } from "@/lib/api/client"
import type { JobOpportunity, OpportunityAssessment } from "@/lib/api/opportunity-types"
import type { CompanyTargetPage } from "@/lib/api/company-types"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { OpportunityFilters } from "@/components/app/opportunities/filters"
import { OpportunitiesTable } from "@/components/app/opportunities/opportunities-table"
import { CompanyTargetsTable } from "@/components/app/companies/company-targets-table"
import { RevealGroup } from "@/components/ui/reveal"

// El controlador no documenta sus query params en OpenAPI (faltan
// decoradores @ApiQuery en opportunities/assessments/company-targets), así
// que el cliente tipado los rechaza; se llama con fetch directo, igual que
// uploadResume en perfil/actions.ts.
async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.API_URL}${path}`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
  })
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  return res.json() as Promise<T>
}

async function PortalesData({
  searchParams,
}: {
  searchParams: Promise<{ certainty?: string; lifecycle?: string }>
}) {
  const { certainty, lifecycle } = await searchParams
  const opportunitiesQuery = new URLSearchParams({ sort: "score" })
  if (certainty) opportunitiesQuery.set("certainty", certainty)
  if (lifecycle) opportunitiesQuery.set("lifecycle", lifecycle)

  const [opportunities, assessments] = await Promise.all([
    fetchJson<JobOpportunity[]>(`/opportunities?${opportunitiesQuery.toString()}`),
    fetchJson<OpportunityAssessment[]>(`/assessments?targetType=JOB_OPPORTUNITY`),
  ])

  // Más reciente primero (ya viene ordenado por el backend); nos quedamos
  // con un único assessment por oportunidad para la celda de encaje.
  const assessmentsByOpportunityId = new Map<string, OpportunityAssessment>()
  for (const assessment of assessments) {
    if (!assessment.jobOpportunityId) continue
    if (!assessmentsByOpportunityId.has(assessment.jobOpportunityId)) {
      assessmentsByOpportunityId.set(assessment.jobOpportunityId, assessment)
    }
  }

  return (
    <OpportunitiesTable
      opportunities={opportunities}
      assessmentsByOpportunityId={assessmentsByOpportunityId}
    />
  )
}

// Máximo de GET /company-targets por página; el resto se ve paginado en
// /companies.
const COMPANY_TAB_LIMIT = 100

async function CompanyTabData() {
  // GET /company-targets devuelve una página con contactos y señales ya
  // incluidos; aquí basta con los primeros por encaje.
  const { items, total } = await fetchJson<CompanyTargetPage>(
    `/company-targets?sort=score&pageSize=${COMPANY_TAB_LIMIT}`,
  )
  return (
    <div className="space-y-2">
      {total > items.length && (
        <p className="text-sm text-muted-foreground" role="status">
          Mostrando {items.length} de {total} empresas (las de mayor encaje).{" "}
          <Link href="/companies?sort=score" className="underline underline-offset-4">
            Ver todas en Empresas
          </Link>
        </p>
      )}
      <CompanyTargetsTable targets={items} emptyMessage="No hay empresas objetivo todavía." />
    </div>
  )
}

export default function OportunidadesPage({
  searchParams,
}: {
  searchParams: Promise<{ certainty?: string; lifecycle?: string }>
}) {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Oportunidades</h1>
        <p className="text-sm text-muted-foreground">
          Todo lo que el sistema encontró, ordenado por mayor probabilidad de encaje primero.
        </p>
      </div>

      <Tabs defaultValue="portales">
        <TabsList>
          <TabsTrigger value="portales">Portales</TabsTrigger>
          <TabsTrigger value="company">Company</TabsTrigger>
        </TabsList>

        <TabsContent value="portales" className="space-y-4">
          <Suspense fallback={<Skeleton className="h-8 w-64" />}>
            <OpportunityFilters />
          </Suspense>
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <PortalesData searchParams={searchParams} />
          </Suspense>
        </TabsContent>

        <TabsContent value="company" className="space-y-4">
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <CompanyTabData />
          </Suspense>
        </TabsContent>
      </Tabs>
    </RevealGroup>
  )
}
