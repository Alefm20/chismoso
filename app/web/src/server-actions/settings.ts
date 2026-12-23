"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { Criterion, DisqualifyingCriterion } from "@/lib/api/scoring-types"

export async function createScoringConfigVersion(input: {
  criteria: Criterion[]
  disqualifyingCriteria: DisqualifyingCriterion[]
  threshold: number
  aiExplanationEnabled: boolean
}) {
  try {
    unwrap(await api.POST("/scoring-config", { body: input }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/settings")
  return { error: null }
}
