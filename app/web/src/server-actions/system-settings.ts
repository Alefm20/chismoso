"use server"

import { revalidatePath } from "next/cache"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { AutonomyPolicies, Budgets } from "@/lib/api/autonomy-types"
import type { SendLimits } from "@/lib/api/send-types"

export async function updateSystemSettings(input: {
  autonomyPolicies?: Partial<AutonomyPolicies>
  budgets?: Partial<Budgets>
  sendLimits?: Partial<SendLimits>
}) {
  try {
    unwrap(await api.PUT("/system-settings", { body: input }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/settings")
  return { error: null }
}

export async function setKillSwitch(enabled: boolean) {
  try {
    unwrap(await api.POST("/system-settings/kill-switch", { body: { enabled } }))
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Error inesperado" }
  }
  revalidatePath("/settings")
  return { error: null }
}
