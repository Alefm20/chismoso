"use server"

import { revalidatePath } from "next/cache"
import type { ActionResult } from "@/lib/api/api-errors"
import { apiFetch, getApi, unwrap } from "@/lib/api/client"
import type { AgentGoal, NewScheduledAgent, SuggestionStatus } from "@/lib/api/autonomy-types"
import { attempt } from "./result"

type Result = { error: string | null }

async function run(fn: () => Promise<unknown>): Promise<Result> {
  const { error } = await attempt(fn)
  if (error === null) revalidatePath("/agent")
  return { error }
}

export async function createGoal(input: {
  title: string
  description?: string
  targetCount?: number
}): Promise<Result> {
  // La API aún exige el tipo y la lista de búsquedas; la web ya no los pregunta.
  const body = { ...input, kind: "CLIENT" as const, searchDefinitionIds: [] }
  return run(async () => unwrap(await (await getApi()).POST("/goals", { body })))
}

/** Trabaja en nombre de quien lo crea: la API comprueba que tiene los permisos que pide su tipo. */
export async function createScheduledAgent(input: NewScheduledAgent): Promise<ActionResult<AgentGoal>> {
  const result = await attempt(() => apiFetch<AgentGoal>("/goals", { method: "POST", body: JSON.stringify(input) }))
  if (result.error === null) revalidatePath("/agent")
  return result
}

export async function pauseGoal(id: string): Promise<Result> {
  return run(async () =>
    unwrap(await (await getApi()).POST("/goals/{id}/pause", { params: { path: { id } } })),
  )
}

export async function resumeGoal(id: string): Promise<Result> {
  return run(async () =>
    unwrap(await (await getApi()).POST("/goals/{id}/resume", { params: { path: { id } } })),
  )
}

export async function stopGoal(id: string): Promise<Result> {
  return run(async () =>
    unwrap(await (await getApi()).POST("/goals/{id}/stop", { params: { path: { id } } })),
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
  const result = await attempt(async () =>
    unwrap<{ status?: SuggestionStatus } | null>(
      await (await getApi()).POST("/agent-runs/{id}/suggestions/{index}", {
        params: { path: { id: runId, index } },
        body: { status },
      }),
    ),
  )
  if (result.error !== null) return { error: result.error }
  revalidatePath("/agent")
  return { error: null, status: result.data?.status }
}
