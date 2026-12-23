"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type {
  DiscoveryRun,
  SearchLaunch,
  SourcePurpose,
  SourceTestResult,
  SearchFrequency,
  SourcePath,
  TriggerKind,
} from "@/lib/api/search-types"

type Result<T> = { data: T; error: null } | { data: null; error: string }

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Error inesperado"
}

export async function toggleSourceEnabled(id: string, enabled: boolean) {
  try {
    unwrap(await api.PATCH("/sources/{id}", { params: { path: { id } }, body: { enabled } }))
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/search")
  return { error: null }
}

export async function toggleDefinitionActive(id: string, active: boolean) {
  try {
    unwrap(
      await api.PATCH("/search-definitions/{id}", {
        params: { path: { id } },
        body: { active },
      }),
    )
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/search")
  return { error: null }
}

export interface SearchCriteria {
  terms: string[]
  zones: string[]
  technologies: string[]
}

export interface SearchScheduling {
  triggers: TriggerKind[]
  frequency: SearchFrequency | null
}

// Editar una búsqueda guardada: criterios y activadores (Programar/Editar).
export async function updateSearch(
  id: string,
  input: SearchCriteria & SearchScheduling & { name: string },
) {
  try {
    unwrap(
      await api.PATCH("/search-definitions/{id}", {
        params: { path: { id } },
        body: input,
      }),
    )
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/search")
  return { error: null }
}

// Búsqueda definida en el modal: se guarda en el historial con sus
// activadores y, si launchNow, se lanza ya con el activador MANUAL.
export async function createSearch(
  input: SearchCriteria &
    SearchScheduling & {
      name: string
      path: SourcePath
      sourceIds: string[]
      purpose: SourcePurpose
      launchNow: boolean
    },
): Promise<Result<{ id: string; launched: boolean }>> {
  const { launchNow, frequency, ...body } = input
  let id: string
  try {
    const created = unwrap<{ id: string }>(
      await api.POST("/search-definitions", {
        body: { ...body, ...(frequency ? { frequency } : {}) },
      }),
    )
    id = created.id
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }

  if (launchNow) {
    const launched = await launchSearch(id)
    if (launched.error) {
      revalidatePath("/search")
      return { data: null, error: `Búsqueda guardada, pero no se pudo lanzar: ${launched.error}` }
    }
  }
  revalidatePath("/search")
  return { data: { id, launched: launchNow }, error: null }
}

// Lanzar (o repetir) una búsqueda desde el dashboard: activador MANUAL.
export async function launchSearch(id: string) {
  try {
    unwrap(
      await api.POST("/search-definitions/{id}/runs", {
        params: { path: { id } },
        body: { trigger: "MANUAL" },
      }),
    )
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/search")
  return { error: null }
}

// Se lee en el servidor: el cliente de la API no puede usarse en el
// navegador (DEC-010, sin API_URL ni WEB_CLIENT_KEY allí).
export async function listSearchRuns(id: string): Promise<Result<DiscoveryRun[]>> {
  try {
    return {
      data: unwrap<DiscoveryRun[]>(
        await api.GET("/search-definitions/{id}/runs", { params: { path: { id } } }),
      ),
      error: null,
    }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

// Bandeja de actividad: lanzamientos en curso y terminados hace poco, los
// lance quien los lance (web, agente o programación).
export async function getSearchActivity(): Promise<Result<SearchLaunch[]>> {
  try {
    return { data: unwrap<SearchLaunch[]>(await api.GET("/runs/activity")), error: null }
  } catch (err) {
    return { data: null, error: errorMessage(err) }
  }
}

// Elimina la búsqueda y su historial (la API conserva lo que encontró y
// rechaza con 409 si tiene ejecuciones en curso).
export async function deleteSearch(id: string) {
  try {
    unwrap(await api.DELETE("/search-definitions/{id}", { params: { path: { id } } }))
  } catch (err) {
    return { error: errorMessage(err) }
  }
  revalidatePath("/search")
  return { error: null }
}

// «Probar fuente»: consulta mínima al conector; el catálogo se actualiza con
// el resultado (estado y último error).
export async function testSource(id: string): Promise<SourceTestResult | { error: string }> {
  try {
    const result = unwrap<SourceTestResult>(
      await api.POST("/sources/{id}/test", { params: { path: { id } } }),
    )
    revalidatePath("/search")
    return result
  } catch (err) {
    return { error: errorMessage(err) }
  }
}
