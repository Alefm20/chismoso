"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { CompanyEnrichment, CompanyEnrichmentMode } from "@/lib/api/company-types"

type Result<T> = { data: T; error: null } | { data: null; error: string }

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Error inesperado"
}

// RULE-008 / CON-009: la persona lanza la investigación de la web pública;
// la API la encola y el worker la procesa en segundo plano.
// mode AGENT: un agente investiga web, buscadores y LinkedIn (sin web, también).
export async function enrichCompany(
  companyId: string,
  mode: CompanyEnrichmentMode = "SCRAPER",
): Promise<Result<CompanyEnrichment>> {
  try {
    const data = unwrap<CompanyEnrichment>(
      await api.POST("/companies/{id}/enrich", {
        params: { path: { id: companyId } },
        body: { mode },
      }),
    )
    return { data, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

export async function getCompanyEnrichment(id: string): Promise<Result<CompanyEnrichment>> {
  try {
    const data = unwrap<CompanyEnrichment>(
      await api.GET("/company-enrichments/{id}", { params: { path: { id } } }),
    )
    if (data.status !== "QUEUED" && data.status !== "RUNNING") {
      revalidatePath("/companies")
      revalidatePath("/opportunities")
    }
    return { data, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

// Último enriquecimiento de la empresa (para mostrarlo al abrir el detalle y
// reanudar el seguimiento si sigue en curso). Sin ninguno: data null.
export async function getLatestCompanyEnrichment(
  companyId: string,
): Promise<Result<CompanyEnrichment | null>> {
  try {
    const data = unwrap<CompanyEnrichment>(
      await api.GET("/companies/{id}/enrichment", { params: { path: { id: companyId } } }),
    )
    return { data, error: null }
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { data: null, error: null }
    return { data: null, error: errorMessage(err) }
  }
}
