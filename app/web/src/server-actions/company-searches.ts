"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type {
  CompanyRelationship,
  CompanySearchCategory,
  CompanySearchRun,
} from "@/lib/api/company-types"
import type { paths } from "@/lib/api/schema"

type LaunchBody = NonNullable<
  paths["/company-searches"]["post"]["requestBody"]
>["content"]["application/json"]

type Result<T> = { data: T; error: null } | { data: null; error: string }

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Error inesperado"
}

export async function listCompanySearchCategories(): Promise<Result<CompanySearchCategory[]>> {
  try {
    return {
      data: unwrap<CompanySearchCategory[]>(await api.GET("/company-searches/categories")),
      error: null,
    }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

// Búsqueda OSM lanzada por la persona (CON-009): la API crea la
// SearchDefinition y el run; el worker la procesa en segundo plano.
export async function launchCompanySearch(input: {
  categories: string[]
  zone: string
  relationship: CompanyRelationship
  limit: number
}): Promise<Result<CompanySearchRun>> {
  try {
    const run = unwrap<CompanySearchRun>(
      await api.POST("/company-searches", { body: input as LaunchBody }),
    )
    return { data: run, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

export async function getCompanySearchRun(id: string): Promise<Result<CompanySearchRun>> {
  try {
    const run = unwrap<CompanySearchRun>(
      await api.GET("/company-searches/runs/{id}", { params: { path: { id } } }),
    )
    if (run.status !== "RUNNING") revalidatePath("/companies")
    return { data: run, error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}
