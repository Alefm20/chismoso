"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"

export async function verifyOpportunity(id: string) {
  try {
    unwrap(await api.PATCH("/opportunities/{id}/verify", { params: { path: { id } } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/opportunities")
  return { error: null }
}

export async function createOpportunityAssessment(opportunityId: string) {
  try {
    unwrap(
      await api.POST("/assessments", {
        body: { targetType: "JOB_OPPORTUNITY", targetId: opportunityId },
      }),
    )
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/opportunities")
  return { error: null }
}
