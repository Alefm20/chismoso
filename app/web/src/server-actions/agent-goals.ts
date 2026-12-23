"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { SuggestionStatus } from "@/lib/api/autonomy-types"

type Result = { error: string | null }

async function run(fn: () => Promise<unknown>): Promise<Result> {
  try {
    await fn()
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/agent")
  return { error: null }
}

export async function createGoal(input: {
  title: string
  description?: string
  targetCount?: number
}): Promise<Result> {
  // La API aún exige el tipo y la lista de búsquedas; la web ya no los pregunta.
  const body = { ...input, kind: "CLIENT" as const, searchDefinitionIds: [] }
  return run(async () => unwrap(await api.POST("/goals", { body })))
}

export async function pauseGoal(id: string): Promise<Result> {
  return run(async () =>
    unwrap(await api.POST("/goals/{id}/pause", { params: { path: { id } } })),
  )
}

export async function resumeGoal(id: string): Promise<Result> {
  return run(async () =>
    unwrap(await api.POST("/goals/{id}/resume", { params: { path: { id } } })),
  )
}

export async function stopGoal(id: string): Promise<Result> {
  return run(async () =>
    unwrap(await api.POST("/goals/{id}/stop", { params: { path: { id } } })),
  )
}

// Con propuesta (proposalId) aceptar la CONFIRMA y ejecuta la acción interna por
// la vía normal; sin ella solo registra la decisión (DEC-090). Devuelve el
// estado que fija la API (puede ser FAILED/EXPIRED si la acción no pudo hacerse).
export async function decideSuggestion(
  runId: string,
  index: number,
  status: "ACCEPTED" | "DISMISSED",
): Promise<{ error: string | null; status?: SuggestionStatus }> {
  let applied: SuggestionStatus | undefined
  try {
    const data = unwrap<{ status?: SuggestionStatus } | null>(
      await api.POST("/agent-runs/{id}/suggestions/{index}", {
        params: { path: { id: runId, index } },
        body: { status },
      }),
    )
    applied = data?.status
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/agent")
  return { error: null, status: applied }
}
